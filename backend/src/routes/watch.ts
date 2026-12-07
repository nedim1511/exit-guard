import { PublicKey } from '@solana/web3.js';
import { Router, type Request } from 'express';
import { z } from 'zod';
import type { AppConfig } from '../config';
import type { ExitGuardsStore } from '../db';
import type { PushService } from '../services/push';
import type { ScannerService } from '../services/scanner';

const MAX_WATCHES_PER_WALLET = 10;

const createWatchSchema = z.object({
  walletPubkey: z.string().min(32).max(64),
  mint: z.string().min(32).max(64),
  pushToken: z.string().min(10).max(512).nullable().optional(),
  sessionToken: z.string().min(16).optional(),
});

const testPushSchema = z.object({
  walletPubkey: z.string().min(32).max(64).optional(),
  mint: z.string().min(32).max(64).optional(),
  sessionToken: z.string().min(16).optional(),
});

function extractSessionToken(req: Request, bodyToken?: string): string | null {
  const header = req.headers['x-session-token'];
  if (typeof header === 'string' && header.trim()) {
    return header.trim();
  }
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    return auth.slice('Bearer '.length).trim();
  }
  return bodyToken?.trim() || null;
}

export function createWatchRouter(deps: {
  config: AppConfig;
  store: ExitGuardsStore;
  scanner: ScannerService;
  push: PushService;
}) {
  const router = Router();

  router.get('/watch', (req, res) => {
    try {
      const rawWallet =
        typeof req.query.wallet === 'string' ? req.query.wallet.trim() : '';
      if (!rawWallet) {
        res
          .status(400)
          .json({ error: 'wallet query parameter is required', code: 'INVALID_REQUEST' });
        return;
      }

      let walletPubkey: string;
      try {
        walletPubkey = new PublicKey(rawWallet).toBase58();
      } catch {
        res
          .status(400)
          .json({ error: 'Invalid Solana wallet address', code: 'INVALID_PUBKEY' });
        return;
      }

      const token = extractSessionToken(req);
      const session = token ? deps.store.getDeviceSession(token) : undefined;
      if (!session || session.wallet_pubkey !== walletPubkey) {
        res.status(401).json({
          error: 'Verified MWA session required to read wallet watches',
          code: 'SESSION_REQUIRED',
        });
        return;
      }

      const watches = deps.store.getWatchesForWallet(walletPubkey).map((watch) => {
        const pool = deps.store.getPinnedPoolByMint(watch.mint);
        const baselineReserveUsd =
          watch.baseline_reserve_usd > 0
            ? watch.baseline_reserve_usd
            : (pool?.baseline_reserve_usd ?? null);
        const baselineAt = watch.baseline_at || pool?.baseline_at || null;
        const currentReserveUsd = pool?.last_reserve_usd ?? null;
        const reserveChangePct =
          baselineReserveUsd !== null &&
          currentReserveUsd !== null &&
          baselineReserveUsd > 0
            ? ((currentReserveUsd - baselineReserveUsd) / baselineReserveUsd) * 100
            : null;

        return {
          mint: watch.mint,
          poolAddress: watch.pool_address,
          poolName: pool?.pool_name ?? null,
          thresholdPct: watch.threshold_pct,
          baselineReserveUsd,
          baselineAt,
          currentReserveUsd,
          reserveChangePct,
          lastAlertedAt: watch.last_alerted_at,
          createdAt: watch.created_at,
        };
      });

      res.json({ walletPubkey, watches });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load watches',
        code: 'WATCH_LOOKUP_FAILED',
      });
    }
  });

  router.post('/watch', async (req, res) => {
    try {
      const parsed = createWatchSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid watch payload', code: 'INVALID_REQUEST' });
        return;
      }

      let walletPubkey: string;
      let mint: string;
      try {
        walletPubkey = new PublicKey(parsed.data.walletPubkey).toBase58();
        mint = new PublicKey(parsed.data.mint).toBase58();
      } catch {
        res.status(400).json({ error: 'Invalid Solana address', code: 'INVALID_PUBKEY' });
        return;
      }

      const token = extractSessionToken(req, parsed.data.sessionToken);
      const session = token ? deps.store.getDeviceSession(token) : undefined;
      if (!session || session.wallet_pubkey !== walletPubkey) {
        res.status(401).json({
          error: 'Verified MWA session required to manage watches',
          code: 'SESSION_REQUIRED',
        });
        return;
      }

      const existingWatches = deps.store.getWatchesForWallet(walletPubkey);
      const alreadyWatchingMint = existingWatches.some((w) => w.mint === mint);
      if (!alreadyWatchingMint && existingWatches.length >= MAX_WATCHES_PER_WALLET) {
        res.status(400).json({
          error: `Watch limit reached (max ${MAX_WATCHES_PER_WALLET} active watches per wallet)`,
          code: 'WATCH_LIMIT_REACHED',
        });
        return;
      }

      const pinned = await deps.scanner.pinTopPoolForMint(mint, 'user');
      if (
        !pinned ||
        pinned.currentReserveUsd === null ||
        !Number.isFinite(pinned.currentReserveUsd) ||
        pinned.currentReserveUsd <= 0
      ) {
        res.status(404).json({
          error: 'No CoinGecko liquidity pool with positive USD reserve found for this token',
          code: 'POOL_NOT_FOUND',
        });
        return;
      }

      const nowIso = new Date().toISOString();
      const registerWatchTx = deps.store.db.transaction(() => {
        const freshSession = deps.store.getDeviceSession(session.session_token, nowIso);
        if (!freshSession || freshSession.wallet_pubkey !== walletPubkey) {
          return { error: 'SESSION_REQUIRED' as const };
        }

        const currentWatches = deps.store.getWatchesForWallet(walletPubkey);
        const alreadyWatched = currentWatches.some((w) => w.mint === mint);
        if (!alreadyWatched && currentWatches.length >= MAX_WATCHES_PER_WALLET) {
          return { error: 'WATCH_LIMIT_REACHED' as const };
        }

        const pushToken = parsed.data.pushToken ?? freshSession.push_token ?? null;
        if (parsed.data.pushToken) {
          deps.store.updateSessionPushToken(
            freshSession.session_token,
            parsed.data.pushToken,
            nowIso
          );
        }

        const watch = deps.store.upsertDeviceWatch({
          walletPubkey,
          pushToken,
          mint,
          poolAddress: pinned.poolAddress,
          thresholdPct: deps.config.watchThresholdPct,
          baselineReserveUsd: pinned.currentReserveUsd!,
          nowIso,
        });
        return { error: null, watch };
      });
      const txResult = registerWatchTx();
      if (txResult.error === 'SESSION_REQUIRED') {
        res.status(401).json({
          error: 'Verified MWA session required to manage watches',
          code: 'SESSION_REQUIRED',
        });
        return;
      }
      if (txResult.error === 'WATCH_LIMIT_REACHED') {
        res.status(400).json({
          error: `Watch limit reached (max ${MAX_WATCHES_PER_WALLET} active watches per wallet)`,
          code: 'WATCH_LIMIT_REACHED',
        });
        return;
      }

      const watch = txResult.watch;
      const activeTokens = deps.store.getActivePushTokensForWallet(walletPubkey, nowIso);

      res.json({
        ok: true,
        watch: {
          mint: watch.mint,
          poolAddress: watch.pool_address,
          poolName: pinned.poolName,
          thresholdPct: watch.threshold_pct,
          baselineReserveUsd: watch.baseline_reserve_usd,
          baselineAt: watch.baseline_at,
          currentReserveUsd: pinned.currentReserveUsd,
          pushTokenRegistered: Boolean(watch.push_token || activeTokens.length > 0),
        },
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to register pool watch',
        code: 'WATCH_FAILED',
      });
    }
  });

  router.delete('/watch/:mint', (req, res) => {
    const rawWallet =
      typeof req.query.wallet === 'string'
        ? req.query.wallet.trim()
        : typeof req.body?.walletPubkey === 'string'
          ? req.body.walletPubkey.trim()
          : '';
    if (!rawWallet) {
      res.status(400).json({ error: 'wallet is required', code: 'INVALID_REQUEST' });
      return;
    }

    let walletPubkey: string;
    let mint: string;
    try {
      walletPubkey = new PublicKey(rawWallet).toBase58();
      mint = new PublicKey(req.params.mint).toBase58();
    } catch {
      res.status(400).json({ error: 'Invalid Solana address', code: 'INVALID_PUBKEY' });
      return;
    }

    const token = extractSessionToken(req, req.body?.sessionToken);
    const session = token ? deps.store.getDeviceSession(token) : undefined;
    if (!session || session.wallet_pubkey !== walletPubkey) {
      res.status(401).json({
        error: 'Verified MWA session required to remove watches',
        code: 'SESSION_REQUIRED',
      });
      return;
    }

    const deleted = deps.store.deleteDeviceWatch(walletPubkey, mint);
    res.json({ ok: true, deleted: deleted > 0 });
  });

  router.post('/push/test', async (req, res) => {
    try {
      const parsed = testPushSchema.safeParse(req.body);
      if (!parsed.success) {
        res
          .status(400)
          .json({ error: 'Invalid push test request', code: 'INVALID_REQUEST' });
        return;
      }

      const token = extractSessionToken(req, parsed.data.sessionToken);
      const session = token ? deps.store.getDeviceSession(token) : undefined;
      if (!session) {
        res.status(401).json({
          sent: false,
          provider: 'unconfigured',
          error: 'Verified MWA session required to send remote test push',
          code: 'SESSION_REQUIRED',
        });
        return;
      }

      if (parsed.data.walletPubkey) {
        try {
          const pubkey = new PublicKey(parsed.data.walletPubkey).toBase58();
          if (pubkey !== session.wallet_pubkey) {
            res.status(401).json({
              sent: false,
              provider: 'unconfigured',
              error: 'Session does not match walletPubkey',
              code: 'SESSION_MISMATCH',
            });
            return;
          }
        } catch {
          res.status(400).json({ error: 'Invalid walletPubkey', code: 'INVALID_PUBKEY' });
          return;
        }
      }

      // Strictly send ONLY to the push token bound to this verified session.
      const pushToken = session.push_token || '';
      const targetMint =
        parsed.data.mint || '5xpFkGq6bQ7YdBu55UNcqv75XUH3KMA5FqqtMgSupump';

      if (!pushToken) {
        res.status(400).json({
          sent: false,
          provider: 'unconfigured',
          error:
            'No device push token registered on this session (emulator may lack Google Play Services; use Local Test Alert)',
          code: 'NO_PUSH_TOKEN',
        });
        return;
      }

      const result = await deps.push.sendAlert({
        pushToken,
        title: 'Test Alert: ExitGuards Push Active',
        body: 'Tap to open holding details and fetch a fresh Jupiter quote.',
        data: {
          mint: targetMint,
          wallet: session.wallet_pubkey,
          url: `exitguards://holding/${targetMint}?wallet=${session.wallet_pubkey}`,
          isTestAlert: 'true',
        },
      });

      res.status(result.sent ? 200 : 502).json(result);
    } catch (err) {
      res.status(502).json({
        sent: false,
        provider: 'unconfigured',
        error: err instanceof Error ? err.message : 'Test push failed',
        code: 'PUSH_TEST_FAILED',
      });
    }
  });

  return router;
}
