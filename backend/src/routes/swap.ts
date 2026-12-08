import { PublicKey, VersionedTransaction } from '@solana/web3.js';
import { Router } from 'express';
import { z } from 'zod';
import { resolveOutputToken, SOL_MINT, type AppConfig } from '../config';
import type { ExitGuardsStore } from '../db';
import { JupiterService } from '../services/jupiter';
import {
  computeTransactionMessageHash,
  rawToUi,
  SolanaService,
} from '../services/solana';

const buildSchema = z.object({
  walletPubkey: z.string().min(32).max(64),
  inputMint: z.string().min(32).max(64),
  outputMint: z.enum(['USDC', 'SOL', 'SKR']).default('USDC'),
  amountRaw: z.string().regex(/^\d+$/).optional(),
  expectedMinOutRaw: z.string().regex(/^\d+$/),
  slippageBps: z.number().int().min(10).max(500).default(150),
});

const verifySchema = z.object({
  signature: z.string().min(32).max(128),
  walletPubkey: z.string().min(32).max(64),
  inputMint: z.string().min(32).max(64),
  outputMint: z.enum(['USDC', 'SOL', 'SKR']).default('USDC'),
  lastValidBlockHeight: z.number().int().positive().nullable().optional(),
  txMessageHash: z.string().length(64).nullable().optional(),
});

export function createSwapRouter(deps: {
  config: AppConfig;
  store: ExitGuardsStore;
  solana: SolanaService;
  jupiter: JupiterService;
}) {
  const router = Router();

  router.post('/build', async (req, res) => {
    const parsed = buildSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid swap build request (walletPubkey, inputMint, expectedMinOutRaw required)',
        code: 'INVALID_REQUEST',
      });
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

    const expectedMinOutBigInt = BigInt(parsed.data.expectedMinOutRaw);
    if (expectedMinOutBigInt <= 0n) {
      res.status(400).json({
        error: 'expectedMinOutRaw must be strictly positive',
        code: 'INVALID_REQUEST',
      });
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
            : holding?.hasNonAtaBalance
              ? 'Tokens are in a non-standard token account; consolidate to your primary token account before exiting'
              : 'Wallet has zero spendable balance for this token',
          code: holding?.hasNonAtaBalance ? 'NON_ATA_BALANCE' : 'ZERO_SPENDABLE_BALANCE',
        });
        return;
      }

      let swapAmountRaw = holding.spendableRaw;
      if (parsed.data.amountRaw !== undefined) {
        const requestedRaw = BigInt(parsed.data.amountRaw);
        if (requestedRaw <= 0n) {
          res.status(400).json({
            error: 'Swap amountRaw must be strictly positive',
            code: 'INVALID_AMOUNT',
          });
          return;
        }
        if (requestedRaw > holding.spendableRaw) {
          res.status(409).json({
            error:
              'Available token balance changed since your quote. Refresh to review the updated amount.',
            code: 'BALANCE_CHANGED',
          });
          return;
        }
        swapAmountRaw = requestedRaw;
      }

      const quote = await deps.jupiter.getQuote({
        inputMint,
        outputMint: outputToken.mint,
        amountRaw: swapAmountRaw.toString(),
        slippageBps: parsed.data.slippageBps,
        fresh: true,
        priority: 'swap',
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
        quote.quoteResponse.inputMint !== inputMint ||
        quote.quoteResponse.outputMint !== outputToken.mint ||
        quote.inAmountRaw !== swapAmountRaw.toString()
      ) {
        res.status(502).json({
          error: 'Jupiter quote parameters did not match requested swap',
          code: 'QUOTE_MISMATCH',
        });
        return;
      }

      if (BigInt(quote.outAmountRaw) <= 0n || BigInt(quote.minOutRaw) <= 0n) {
        res.status(422).json({
          error: 'Quote output is zero (position below minimum routable dust)',
          code: 'NO_ROUTE',
        });
        return;
      }

      // Strictly enforce the user's reviewed minimum received floor against fresh minOutRaw.
      if (BigInt(quote.minOutRaw) < expectedMinOutBigInt) {
        res.status(409).json({
          error:
            'Fresh Jupiter minimum received dropped below your reviewed floor. Quote refreshed — review before confirming.',
          code: 'QUOTE_MOVED_WORSE',
          quote: {
            expectedOutRaw: quote.outAmountRaw,
            expectedOutUi: rawToUi(quote.outAmountRaw, outputToken.decimals),
            minOutRaw: quote.minOutRaw,
            minOutUi: rawToUi(quote.minOutRaw, outputToken.decimals),
            routeLabels: quote.routeLabels,
          },
        });
        return;
      }

      // Disable auto-wrapping when exiting an existing wSOL SPL holding to an SPL output
      // so Jupiter debits the wSOL token account instead of wrapping native SOL.
      const txBuild = await deps.jupiter.buildSwapTransaction({
        quoteResponse: quote.quoteResponse,
        userPublicKey: walletPubkey,
        wrapAndUnwrapSol: inputMint !== SOL_MINT,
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

      let txMessageHash: string;
      try {
        const tx = VersionedTransaction.deserialize(
          Buffer.from(txBuild.swapTransactionBase64, 'base64')
        );
        const feePayer = tx.message.staticAccountKeys?.[0]?.toBase58();
        if (!feePayer || feePayer !== walletPubkey) {
          res.status(502).json({
            error: 'Built transaction fee payer does not match wallet',
            code: 'SWAP_BUILD_FAILED',
          });
          return;
        }
        txMessageHash = computeTransactionMessageHash(txBuild.swapTransactionBase64);
      } catch {
        res.status(502).json({
          error: 'Built swap transaction could not be verified before signing',
          code: 'SWAP_BUILD_FAILED',
        });
        return;
      }

      deps.store.saveSwapIntent({
        tx_message_hash: txMessageHash,
        wallet_pubkey: walletPubkey,
        input_mint: inputMint,
        output_mint: outputToken.mint,
        in_amount_raw: quote.inAmountRaw,
        min_out_raw: quote.minOutRaw,
        last_valid_block_height: txBuild.lastValidBlockHeight,
        created_at: new Date().toISOString(),
      });

      res.json({
        swapTransactionBase64: txBuild.swapTransactionBase64,
        txMessageHash,
        lastValidBlockHeight: txBuild.lastValidBlockHeight,
        prioritizationFeeLamports: txBuild.prioritizationFeeLamports,
        maxPriorityFeeLamports: txBuild.maxPriorityFeeLamports,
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
    try {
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
      const explorerUrl = `https://solscan.io/tx/${parsed.data.signature}`;
      const intent = parsed.data.txMessageHash
        ? deps.store.getSwapIntent(parsed.data.txMessageHash)
        : undefined;

      if (!parsed.data.txMessageHash || !intent) {
        res.json({
          status: 'unverified',
          signature: parsed.data.signature,
          reason:
            'Built swap intent not found or expired. Verify this transaction directly on Solscan.',
          outputSymbol: outputToken.symbol,
          explorerUrl,
        });
        return;
      }

      if (
        intent.wallet_pubkey !== walletPubkey ||
        intent.input_mint !== inputMint ||
        intent.output_mint !== outputToken.mint
      ) {
        res.status(400).json({
          error: 'Swap intent does not match wallet or mints',
          code: 'INTENT_MISMATCH',
        });
        return;
      }

      const receipt = await deps.solana.verifySwapReceipt({
        signature: parsed.data.signature,
        walletPubkey,
        inputMint,
        outputMint: outputToken.mint,
        lastValidBlockHeight:
          intent.last_valid_block_height ?? parsed.data.lastValidBlockHeight ?? null,
        expectedMessageHash: intent.tx_message_hash,
        expectedInAmountRaw: intent.in_amount_raw,
        expectedMinOutRaw: intent.min_out_raw,
      });

      res.json({
        ...receipt,
        outputSymbol: outputToken.symbol,
        explorerUrl,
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
