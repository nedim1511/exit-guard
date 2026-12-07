import { PublicKey } from '@solana/web3.js';
import { Router, type Request } from 'express';
import { resolveOutputToken, type AppConfig, type OutputMintSymbol } from '../config';
import type { ExitGuardsStore } from '../db';
import type { ScannerService } from '../services/scanner';

function parseOutputMintParam(raw: unknown): OutputMintSymbol {
  return resolveOutputToken(typeof raw === 'string' ? raw : undefined).symbol;
}

function hasMatchingWalletSession(
  req: Request,
  store: ExitGuardsStore | undefined,
  walletPubkey: string | undefined
): boolean {
  if (!store || !walletPubkey) return false;
  const header = req.headers['x-session-token'];
  const auth = req.headers.authorization;
  const token =
    typeof header === 'string' && header.trim()
      ? header.trim()
      : typeof auth === 'string' && auth.startsWith('Bearer ')
        ? auth.slice('Bearer '.length).trim()
        : '';
  if (!token) return false;
  const session = store.getDeviceSession(token);
  return Boolean(session && session.wallet_pubkey === walletPubkey);
}

export function createScanRouter(deps: {
  config: AppConfig;
  scanner: ScannerService;
  store?: ExitGuardsStore;
}) {
  const router = Router();

  router.get('/demo/scan', async (req, res) => {
    try {
      const outputSymbol = parseOutputMintParam(req.query.outputMint);
      const result = await deps.scanner.scanWallet({
        walletPubkey: deps.config.demoWalletPubkey,
        outputSymbol,
        isDemo: true,
        includeWatchState: false,
      });
      res.json(result);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Demo scan failed',
        code: 'SCAN_FAILED',
      });
    }
  });

  router.get('/wallet/:pubkey/scan', async (req, res) => {
    try {
      const pubkey = new PublicKey(req.params.pubkey).toBase58();
      const outputSymbol = parseOutputMintParam(req.query.outputMint);
      const includeWatchState = hasMatchingWalletSession(req, deps.store, pubkey);
      const result = await deps.scanner.scanWallet({
        walletPubkey: pubkey,
        outputSymbol,
        isDemo: false,
        includeWatchState,
      });
      res.json(result);
    } catch (err) {
      if (err instanceof Error && err.message.includes('Invalid public key')) {
        res.status(400).json({ error: 'Invalid Solana wallet address', code: 'INVALID_PUBKEY' });
        return;
      }
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Wallet scan failed',
        code: 'SCAN_FAILED',
      });
    }
  });

  router.get('/holding/:mint', async (req, res) => {
    try {
      const mint = new PublicKey(req.params.mint).toBase58();
      const walletParam =
        typeof req.query.wallet === 'string' && req.query.wallet.trim()
          ? new PublicKey(req.query.wallet.trim()).toBase58()
          : undefined;
      const outputSymbol = parseOutputMintParam(req.query.outputMint);
      const includeWatchState = hasMatchingWalletSession(req, deps.store, walletParam);

      const holding = await deps.scanner.getSingleHolding({
        mint,
        walletPubkey: walletParam,
        outputSymbol,
        includeWatchState,
      });

      res.json({
        attribution: 'Data provided by CoinGecko',
        outputPriceUsd: holding.outputPriceUsd ?? null,
        holding,
      });
    } catch (err) {
      if (err instanceof Error && err.message.includes('Invalid public key')) {
        res.status(400).json({ error: 'Invalid mint or wallet address', code: 'INVALID_PUBKEY' });
        return;
      }
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Holding lookup failed',
        code: 'HOLDING_LOOKUP_FAILED',
      });
    }
  });

  return router;
}
