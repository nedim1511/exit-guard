import { PublicKey } from '@solana/web3.js';
import { Router } from 'express';
import { resolveOutputToken, type AppConfig, type OutputMintSymbol } from '../config';
import type { ScannerService } from '../services/scanner';

function parseOutputMintParam(raw: unknown): OutputMintSymbol {
  return resolveOutputToken(typeof raw === 'string' ? raw : undefined).symbol;
}

export function createScanRouter(deps: {
  config: AppConfig;
  scanner: ScannerService;
}) {
  const router = Router();

  router.get('/demo/scan', async (req, res) => {
    try {
      const outputSymbol = parseOutputMintParam(req.query.outputMint);
      const result = await deps.scanner.scanWallet({
        walletPubkey: deps.config.demoWalletPubkey,
        outputSymbol,
        isDemo: true,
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
      const result = await deps.scanner.scanWallet({
        walletPubkey: pubkey,
        outputSymbol,
        isDemo: false,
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

      const holding = await deps.scanner.getSingleHolding({
        mint,
        walletPubkey: walletParam,
        outputSymbol,
      });

      res.json({
        attribution: 'Data provided by CoinGecko',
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
