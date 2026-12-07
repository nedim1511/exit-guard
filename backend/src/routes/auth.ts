import crypto from 'node:crypto';
import { PublicKey } from '@solana/web3.js';
import bs58 from 'bs58';
import { Router } from 'express';
import nacl from 'tweetnacl';
import { z } from 'zod';
import type { ExitGuardsStore } from '../db';

const challengeSchema = z.object({
  walletPubkey: z.string().min(32).max(64),
});

const verifySchema = z.object({
  walletPubkey: z.string().min(32).max(64),
  nonce: z.string().min(8).max(128),
  signatureBase64: z.string().min(10).optional(),
  signatureBase58: z.string().min(10).optional(),
  pushToken: z.string().min(10).max(512).nullable().optional(),
});

const pushTokenSyncSchema = z.object({
  pushToken: z.string().min(10).max(512),
});

export function verifySolanaMessageSignature(params: {
  walletPubkey: string;
  message: string;
  signatureBytes: Uint8Array;
}): boolean {
  const pubkeyBytes = new PublicKey(params.walletPubkey).toBytes();
  const messageBytes = Buffer.from(params.message, 'utf8');
  const sig = params.signatureBytes;

  if (sig.length === 64) {
    return nacl.sign.detached.verify(messageBytes, sig, pubkeyBytes);
  }

  // Standard MWA signMessages returns `message || 64-byte-signature`
  if (sig.length === messageBytes.length + 64) {
    const prefix = Buffer.from(sig.subarray(0, messageBytes.length));
    if (!prefix.equals(messageBytes)) {
      return false;
    }
    const sig64 = sig.subarray(messageBytes.length);
    return nacl.sign.detached.verify(messageBytes, sig64, pubkeyBytes);
  }

  return false;
}

export function createAuthRouter(store: ExitGuardsStore) {
  const router = Router();

  router.post('/challenge', (req, res) => {
    const parsed = challengeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid walletPubkey', code: 'INVALID_REQUEST' });
      return;
    }

    let walletPubkey: string;
    try {
      walletPubkey = new PublicKey(parsed.data.walletPubkey).toBase58();
    } catch {
      res.status(400).json({ error: 'Invalid Solana public key', code: 'INVALID_PUBKEY' });
      return;
    }

    const nonce = crypto.randomBytes(16).toString('hex');
    const issuedAt = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const message = [
      'ExitGuards Session Verification',
      `Wallet: ${walletPubkey}`,
      `Nonce: ${nonce}`,
      `Issued At: ${issuedAt}`,
      'Fee: 0 SOL (off-chain signature only)',
    ].join('\n');

    store.createAuthNonce({
      nonce,
      walletPubkey,
      message,
      expiresAt,
    });

    res.json({
      walletPubkey,
      nonce,
      message,
      expiresAt,
    });
  });

  router.post('/verify-session', (req, res) => {
    const parsed = verifySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid verification payload',
        code: 'INVALID_REQUEST',
      });
      return;
    }

    const { nonce, signatureBase64, signatureBase58, pushToken } = parsed.data;
    if (!signatureBase64 && !signatureBase58) {
      res.status(400).json({
        error: 'Missing signatureBase64 or signatureBase58',
        code: 'MISSING_SIGNATURE',
      });
      return;
    }

    let walletPubkey: string;
    try {
      walletPubkey = new PublicKey(parsed.data.walletPubkey).toBase58();
    } catch {
      res.status(400).json({ error: 'Invalid Solana public key', code: 'INVALID_PUBKEY' });
      return;
    }

    const nonceRow = store.getAuthNonce(nonce);
    if (!nonceRow || nonceRow.wallet_pubkey !== walletPubkey) {
      res.status(401).json({ error: 'Unknown verification nonce', code: 'INVALID_NONCE' });
      return;
    }
    if (nonceRow.used_at) {
      res.status(401).json({ error: 'Verification nonce already used', code: 'NONCE_USED' });
      return;
    }
    if (Date.now() > new Date(nonceRow.expires_at).getTime()) {
      res.status(401).json({ error: 'Verification nonce expired', code: 'NONCE_EXPIRED' });
      return;
    }

    let signatureBytes: Uint8Array;
    try {
      signatureBytes = signatureBase64
        ? Buffer.from(signatureBase64, 'base64')
        : bs58.decode(signatureBase58!);
    } catch {
      res.status(400).json({ error: 'Malformed signature encoding', code: 'INVALID_SIGNATURE' });
      return;
    }

    const valid = verifySolanaMessageSignature({
      walletPubkey,
      message: nonceRow.message,
      signatureBytes,
    });

    if (!valid) {
      res.status(401).json({
        error: 'Ed25519 signature verification failed',
        code: 'SIGNATURE_INVALID',
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const claimed = store.claimAuthNonce(nonce, walletPubkey, nowIso);
    if (!claimed) {
      res.status(401).json({
        error: 'Verification nonce already used or expired',
        code: 'NONCE_USED',
      });
      return;
    }

    const sessionToken = crypto.randomBytes(24).toString('hex');
    const session = store.createDeviceSession({
      sessionToken,
      walletPubkey,
      pushToken: pushToken ?? null,
      nowIso,
    });

    res.json({
      ok: true,
      sessionToken: session.session_token,
      walletPubkey: session.wallet_pubkey,
      verifiedAt: session.verified_at,
      expiresAt: session.expires_at,
      pushRegistered: Boolean(session.push_token),
    });
  });

  router.post('/logout', (req, res) => {
    const headerToken = req.headers['x-session-token'];
    const authHeader = req.headers.authorization;
    const bodyToken =
      typeof req.body?.sessionToken === 'string' ? req.body.sessionToken.trim() : '';
    const sessionToken =
      typeof headerToken === 'string' && headerToken.trim()
        ? headerToken.trim()
        : typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
          ? authHeader.slice('Bearer '.length).trim()
          : bodyToken;

    if (!sessionToken) {
      res.status(401).json({
        error: 'Session token required to log out',
        code: 'SESSION_REQUIRED',
      });
      return;
    }

    const revoked = store.revokeDeviceSession(sessionToken);
    res.json({ ok: true, revoked });
  });

  router.post('/push-token', (req, res) => {
    const headerToken = req.headers['x-session-token'];
    const authHeader = req.headers.authorization;
    const sessionToken =
      typeof headerToken === 'string' && headerToken.trim()
        ? headerToken.trim()
        : typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
          ? authHeader.slice('Bearer '.length).trim()
          : '';

    if (!sessionToken) {
      res.status(401).json({
        error: 'Verified MWA session required to sync push token',
        code: 'SESSION_REQUIRED',
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const session = store.getDeviceSession(sessionToken, nowIso);
    if (!session) {
      res.status(401).json({
        error: 'Session not found or expired',
        code: 'SESSION_REQUIRED',
      });
      return;
    }

    const parsed = pushTokenSyncSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid pushToken', code: 'INVALID_REQUEST' });
      return;
    }

    const updated = store.updateSessionPushToken(
      sessionToken,
      parsed.data.pushToken,
      nowIso
    );
    if (!updated) {
      res.status(401).json({
        error: 'Session not found or expired',
        code: 'SESSION_REQUIRED',
      });
      return;
    }

    res.json({ ok: true, pushRegistered: true });
  });

  return router;
}
