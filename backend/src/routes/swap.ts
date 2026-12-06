import { PublicKey } from '@solana/web3.js';
import { Router } from 'express';
import { z } from 'zod';
import { resolveOutputToken, type AppConfig } from '../config';
import { JupiterService } from '../services/jupiter';
import { rawToUi, SolanaService } from '../services/solana';

const buildSchema = z.object({
  walletPubkey: z.string().min(32).max(64),
  inputMint: z.string().min(32).max(64),
  outputMint: z.enum(['USDC', 'SKR']).default('USDC'),
  amountRaw: z.string().regex(/^\d+$/).optional(),
  expectedMinOutRaw: z.string().regex(/^\d+$/).optional(),
  slippageBps: z.number().int().min(10).max(2500).default(150),
});

const verifySchema = z.object({
  signature: z.string().min(32).max(128),
  walletPubkey: z.string().min(32).max(64),
  inputMint: z.string().min(32).max(64),
  outputMint: z.enum(['USDC', 'SKR']).default('USDC'),
});

export function createSwapRouter(deps: {
  config: AppConfig;
  solana: SolanaService;
  jupiter: JupiterService;
}) {
  const router = Router();

  router.post('/build', async (req, res) => {
    const parsed = buildSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid swap build request', code: 'INVALID_REQUEST' });
      return;
    }

    let walletPubkey: string;
    let inputMint: string;
    try {
      walletPubkey = new PublicKey(parsed.data.walletPubkey).toBase58();
      inputMint = new PublicKey(parsed.data.inputMint).toBase58();
    } catch {
      res.status(400).json({ error: 'Invalid Solana public key', code: 'INVALID_PUBKEY' });
      return;
    }

    const outputToken = resolveOutputToken(parsed.data.outputMint);
    if (inputMint === outputToken.mint) {
      res.status(400).json({
        error: `Input mint is already ${outputToken.symbol}`,
        code: 'SAME_MINT',
      });
      return;
    }

    try {
      const holdings = await deps.solana.getSplHoldings(walletPubkey);
      const holding = holdings.find((h) => h.mint === inputMint);
      if (!holding || holding.spendableRaw <= 0n) {
        res.status(400).json({
          error: holding?.isFrozen
            ? 'Token account is frozen and cannot be swapped'
            : 'Wallet has zero spendable balance for this token',
          code: 'ZERO_SPENDABLE_BALANCE',
        });
        return;
      }

      const requestedRaw = parsed.data.amountRaw
        ? BigInt(parsed.data.amountRaw)
        : holding.spendableRaw;
      const swapAmountRaw =
        requestedRaw > 0n && requestedRaw <= holding.spendableRaw
          ? requestedRaw
          : holding.spendableRaw;

      const quote = await deps.jupiter.getQuote({
        inputMint,
        outputMint: outputToken.mint,
        amountRaw: swapAmountRaw.toString(),
        slippageBps: parsed.data.slippageBps,
      });

      if (quote.status === 'no_route') {
        res.status(422).json({ error: quote.reason, code: 'NO_ROUTE' });
        return;
      }

      if (quote.status === 'provider_unavailable') {
        res.status(503).json({ error: quote.reason, code: 'PROVIDER_UNAVAILABLE' });
        return;
      }

      if (
        parsed.data.expectedMinOutRaw &&
        BigInt(quote.outAmountRaw) < BigInt(parsed.data.expectedMinOutRaw)
      ) {
        res.status(409).json({
          error:
            'Fresh Jupiter quote dropped below your reviewed minimum output. Quote refreshed — review before confirming.',
          code: 'QUOTE_MOVED_WORSE',
          quote: {
            expectedOutRaw: quote.outAmountRaw,
            expectedOutUi: rawToUi(quote.outAmountRaw, outputToken.decimals),
            minOutRaw: quote.minOutRaw,
            minOutUi: rawToUi(quote.minOutRaw, outputToken.decimals),
          },
        });
        return;
      }

      const txBuild = await deps.jupiter.buildSwapTransaction({
        quoteResponse: quote.quoteResponse,
        userPublicKey: walletPubkey,
      });

      const sim = await deps.solana.simulateVersionedTransaction(
        txBuild.swapTransactionBase64
      );

      if (!sim.ok) {
        res.status(422).json({
          error: 'Preflight simulation failed before signing',
          code: 'SIMULATION_FAILED',
          simulationError: sim.err,
          logs: sim.logs,
        });
        return;
      }

      res.json({
        swapTransactionBase64: txBuild.swapTransactionBase64,
        lastValidBlockHeight: txBuild.lastValidBlockHeight,
        prioritizationFeeLamports: txBuild.prioritizationFeeLamports,
        simulation: {
          ok: true,
          unitsConsumed: sim.unitsConsumed,
        },
        quote: {
          inputMint,
          outputMint: outputToken.mint,
          outputSymbol: outputToken.symbol,
          inAmountRaw: quote.inAmountRaw,
          inAmountUi: rawToUi(quote.inAmountRaw, holding.decimals),
          expectedOutRaw: quote.outAmountRaw,
          expectedOutUi: rawToUi(quote.outAmountRaw, outputToken.decimals),
          minOutRaw: quote.minOutRaw,
          minOutUi: rawToUi(quote.minOutRaw, outputToken.decimals),
          priceImpactPct: quote.priceImpactPct,
          routeLabels: quote.routeLabels,
          slippageBps: parsed.data.slippageBps,
          expiresAt: new Date(Date.now() + deps.config.quoteTtlMs).toISOString(),
        },
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Swap build failed',
        code: 'SWAP_BUILD_FAILED',
      });
    }
  });

  router.post('/verify', async (req, res) => {
    const parsed = verifySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid verify payload', code: 'INVALID_REQUEST' });
      return;
    }

    let walletPubkey: string;
    let inputMint: string;
    try {
      walletPubkey = new PublicKey(parsed.data.walletPubkey).toBase58();
      inputMint = new PublicKey(parsed.data.inputMint).toBase58();
    } catch {
      res.status(400).json({ error: 'Invalid Solana public key', code: 'INVALID_PUBKEY' });
      return;
    }

    const outputToken = resolveOutputToken(parsed.data.outputMint);

    try {
      const receipt = await deps.solana.verifySwapReceipt({
        signature: parsed.data.signature,
        walletPubkey,
        inputMint,
        outputMint: outputToken.mint,
      });

      res.json({
        ...receipt,
        outputSymbol: outputToken.symbol,
        explorerUrl: `https://solscan.io/tx/${parsed.data.signature}`,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Transaction verification failed',
        code: 'VERIFY_FAILED',
      });
    }
  });

  return router;
}
