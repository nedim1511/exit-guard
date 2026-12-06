import { Keypair } from '@solana/web3.js';
import request from 'supertest';
import nacl from 'tweetnacl';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { OUTPUT_TOKENS } from '../src/config';
import type { CoinGeckoService } from '../src/services/coingecko';
import type { JupiterService } from '../src/services/jupiter';
import type { PushService } from '../src/services/push';
import type { SolanaService } from '../src/services/solana';

const MINT_THIN = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
const MINT_NO_ROUTE = '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr';
const MINT_NO_PRICE = 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm';
const MINT_FROZEN = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const POOL_THIN = '5zpyutJu9ee6jFymDGoK7F6S5Kczqtc9FomP3ueKuyA9';

function createMockContext(opts?: {
  simulateOk?: boolean;
  pushSent?: boolean;
}) {
  const wallet = Keypair.generate();
  const walletPubkey = wallet.publicKey.toBase58();

  const solana = {
    getLatestSlot: vi.fn().mockResolvedValue(478_150_000),
    getSplHoldings: vi.fn().mockResolvedValue([
      {
        mint: MINT_THIN,
        rawBalance: 100_000_000n,
        spendableRaw: 100_000_000n,
        decimals: 6,
        spendableUi: 100,
        tokenProgram: 'spl',
        isFrozen: false,
      },
      {
        mint: MINT_NO_ROUTE,
        rawBalance: 50_000_000n,
        spendableRaw: 50_000_000n,
        decimals: 6,
        spendableUi: 50,
        tokenProgram: 'spl',
        isFrozen: false,
      },
      {
        mint: MINT_NO_PRICE,
        rawBalance: 25_000_000n,
        spendableRaw: 25_000_000n,
        decimals: 6,
        spendableUi: 25,
        tokenProgram: 'token-2022',
        isFrozen: false,
      },
      {
        mint: MINT_FROZEN,
        rawBalance: 10_000_000n,
        spendableRaw: 0n,
        decimals: 6,
        spendableUi: 0,
        tokenProgram: 'spl',
        isFrozen: true,
      },
    ]),
    simulateVersionedTransaction: vi.fn().mockResolvedValue(
      opts?.simulateOk === false
        ? { ok: false, err: { InstructionError: [0, 'SlippageExceeded'] }, unitsConsumed: 55_000, logs: ['SlippageExceeded'] }
        : { ok: true, err: null, unitsConsumed: 120_000, logs: ['Program log: Ok'] }
    ),
    verifySwapReceipt: vi.fn().mockResolvedValue({
      status: 'confirmed',
      signature: '5'.repeat(88),
      slot: 478_150_100,
      blockTime: 1_796_550_000,
      outputMint: OUTPUT_TOKENS.USDC.mint,
      outputDecimals: 6,
      creditedRaw: '69000000',
      creditedUi: 69,
      inputMint: MINT_THIN,
      spentRaw: '100000000',
    }),
  } as unknown as SolanaService;

  const coingecko = {
    getTokensMulti: vi.fn().mockResolvedValue(
      new Map([
        [
          MINT_THIN,
          {
            address: MINT_THIN,
            name: 'Thin Token',
            symbol: 'THIN',
            decimals: 6,
            imageUrl: null,
            priceUsd: 1.0,
            totalReserveInUsd: 50_000,
            topPoolAddresses: [POOL_THIN],
          },
        ],
        [
          MINT_NO_ROUTE,
          {
            address: MINT_NO_ROUTE,
            name: 'Dead Route',
            symbol: 'DEAD',
            decimals: 6,
            imageUrl: null,
            priceUsd: 0.5,
            totalReserveInUsd: 1000,
            topPoolAddresses: [],
          },
        ],
        [
          MINT_NO_PRICE,
          {
            address: MINT_NO_PRICE,
            name: 'Unpriced Token',
            symbol: 'UNPR',
            decimals: 6,
            imageUrl: null,
            priceUsd: null,
            totalReserveInUsd: null,
            topPoolAddresses: [],
          },
        ],
        [
          OUTPUT_TOKENS.USDC.mint,
          {
            address: OUTPUT_TOKENS.USDC.mint,
            name: 'USD Coin',
            symbol: 'USDC',
            decimals: 6,
            imageUrl: null,
            priceUsd: 1.0,
            totalReserveInUsd: 100_000_000,
            topPoolAddresses: [],
          },
        ],
      ])
    ),
    getTokenTopPool: vi.fn().mockResolvedValue(null),
    getPoolsMulti: vi.fn().mockResolvedValue(
      new Map([
        [
          POOL_THIN,
          {
            address: POOL_THIN,
            name: 'THIN / SOL',
            reserveInUsd: 50_000,
            poolCreatedAt: '2026-06-01T00:00:00Z',
            baseTokenAddress: MINT_THIN,
            quoteTokenAddress: 'So11111111111111111111111111111111111111112',
            baseTokenPriceUsd: 1.0,
            quoteTokenPriceUsd: 100.0,
          },
        ],
      ])
    ),
  } as unknown as CoinGeckoService;

  const jupiter = {
    getQuote: vi.fn().mockImplementation(async ({ inputMint }) => {
      if (inputMint === MINT_NO_ROUTE) {
        return { status: 'no_route', reason: 'No executable Jupiter route' };
      }
      return {
        status: 'ok',
        quoteResponse: {
          inputMint,
          inAmount: '100000000',
          outputMint: OUTPUT_TOKENS.USDC.mint,
          outAmount: '69000000',
          otherAmountThreshold: '67965000',
          swapMode: 'ExactIn',
          slippageBps: 150,
          priceImpactPct: '0.31',
        },
        inAmountRaw: '100000000',
        outAmountRaw: '69000000',
        minOutRaw: '67965000',
        priceImpactPct: 0.31,
        routeLabels: ['Raydium'],
      };
    }),
    buildSwapTransaction: vi.fn().mockResolvedValue({
      swapTransactionBase64: Buffer.from('mock-tx-bytes').toString('base64'),
      lastValidBlockHeight: 480_000_000,
      prioritizationFeeLamports: 5000,
    }),
  } as unknown as JupiterService;

  const push = {
    getStatus: vi.fn().mockReturnValue({ fcmEnabled: true, reason: null }),
    sendAlert: vi.fn().mockResolvedValue(
      opts?.pushSent === false
        ? { sent: false, provider: 'fcm', reason: 'Simulated FCM failure' }
        : { sent: true, provider: 'fcm', messageId: 'msg-123' }
    ),
  } as unknown as PushService;

  const ctx = createApp({
    config: {
      sqlitePath: ':memory:',
      demoWalletPubkey: walletPubkey,
      enablePoller: false,
    },
    solana,
    coingecko,
    jupiter,
    push,
  });

  return { ctx, wallet, walletPubkey, solana, coingecko, jupiter, push };
}

describe('ExitGuard backend API', () => {
  it('returns health diagnostics without secrets', async () => {
    const { ctx } = createMockContext();
    const res = await request(ctx.app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.solanaSlot).toBe(478_150_000);
    expect(JSON.stringify(res.body)).not.toContain('COINGECKO_API_KEY');
  });

  it('verifies MWA signMessage signatures (raw 64-byte and message||sig) and rejects replays', async () => {
    const { ctx, wallet, walletPubkey } = createMockContext();

    // 1. Raw 64-byte signature
    const c1 = await request(ctx.app)
      .post('/api/auth/challenge')
      .send({ walletPubkey });
    expect(c1.status).toBe(200);
    const msgBytes1 = Buffer.from(c1.body.message, 'utf8');
    const sig1 = nacl.sign.detached(msgBytes1, wallet.secretKey);

    const v1 = await request(ctx.app)
      .post('/api/auth/verify-session')
      .send({
        walletPubkey,
        nonce: c1.body.nonce,
        signatureBase64: Buffer.from(sig1).toString('base64'),
        pushToken: 'fcm-token-abc123456',
      });
    expect(v1.status).toBe(200);
    expect(v1.body.ok).toBe(true);
    expect(v1.body.sessionToken).toBeTruthy();

    // Replay must fail
    const replay = await request(ctx.app)
      .post('/api/auth/verify-session')
      .send({
        walletPubkey,
        nonce: c1.body.nonce,
        signatureBase64: Buffer.from(sig1).toString('base64'),
      });
    expect(replay.status).toBe(401);

    // 2. Combined MWA `message || signature` format
    const c2 = await request(ctx.app)
      .post('/api/auth/challenge')
      .send({ walletPubkey });
    const msgBytes2 = Buffer.from(c2.body.message, 'utf8');
    const sig2 = nacl.sign.detached(msgBytes2, wallet.secretKey);
    const combined = Buffer.concat([msgBytes2, Buffer.from(sig2)]);

    const v2 = await request(ctx.app)
      .post('/api/auth/verify-session')
      .send({
        walletPubkey,
        nonce: c2.body.nonce,
        signatureBase64: combined.toString('base64'),
      });
    expect(v2.status).toBe(200);
    expect(v2.body.ok).toBe(true);
  });

  it('scans holdings with explicit states and calculates exact exit gap', async () => {
    const { ctx } = createMockContext();
    const res = await request(ctx.app).get('/api/demo/scan?outputMint=USDC');
    expect(res.status).toBe(200);
    expect(res.body.isDemo).toBe(true);
    expect(res.body.attribution).toBe('Data provided by CoinGecko');

    const byMint = new Map(
      res.body.holdings.map((h: { mint: string }) => [h.mint, h])
    );
    const thin = byMint.get(MINT_THIN) as Record<string, unknown>;
    expect(thin.status).toBe('executable');
    expect(thin.referenceValueUsd).toBeCloseTo(100, 4);
    expect(thin.executableOutUi).toBeCloseTo(69, 4);
    expect(thin.exitGapPct).toBeCloseTo(31, 4);
    expect((thin.pinnedPool as Record<string, unknown>).poolAddress).toBe(POOL_THIN);

    const noRoute = byMint.get(MINT_NO_ROUTE) as Record<string, unknown>;
    expect(noRoute.status).toBe('no_route');

    const noPrice = byMint.get(MINT_NO_PRICE) as Record<string, unknown>;
    expect(noPrice.status).toBe('missing_reference_price');

    const frozen = byMint.get(MINT_FROZEN) as Record<string, unknown>;
    expect(frozen.status).toBe('frozen');
  });

  it('builds swap tx only with preflight simulation passing and rejects failed simulation', async () => {
    const { ctx, walletPubkey } = createMockContext({ simulateOk: true });
    const okRes = await request(ctx.app).post('/api/swap/build').send({
      walletPubkey,
      inputMint: MINT_THIN,
      outputMint: 'USDC',
    });
    expect(okRes.status).toBe(200);
    expect(okRes.body.swapTransactionBase64).toBeTruthy();
    expect(okRes.body.simulation.ok).toBe(true);
    expect(okRes.body.quote.minOutUi).toBeCloseTo(67.965, 3);

    const failCtx = createMockContext({ simulateOk: false });
    const failRes = await request(failCtx.ctx.app).post('/api/swap/build').send({
      walletPubkey: failCtx.walletPubkey,
      inputMint: MINT_THIN,
      outputMint: 'USDC',
    });
    expect(failRes.status).toBe(422);
    expect(failRes.body.code).toBe('SIMULATION_FAILED');

    // Guard against quote worsening below user's reviewed minOut before signing
    const worseRes = await request(ctx.app).post('/api/swap/build').send({
      walletPubkey,
      inputMint: MINT_THIN,
      outputMint: 'USDC',
      expectedMinOutRaw: '80000000', // fresh mock out is 69000000 < 80000000
    });
    expect(worseRes.status).toBe(409);
    expect(worseRes.body.code).toBe('QUOTE_MOVED_WORSE');
  });

  it('verifies swap receipt with on-chain balance delta', async () => {
    const { ctx, walletPubkey } = createMockContext();
    const res = await request(ctx.app).post('/api/swap/verify').send({
      signature: '5'.repeat(88),
      walletPubkey,
      inputMint: MINT_THIN,
      outputMint: 'USDC',
    });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('confirmed');
    expect(res.body.creditedUi).toBe(69);
    expect(res.body.outputSymbol).toBe('USDC');
  });

  it('requires verified session to register watch and sends remote test push', async () => {
    const { ctx, wallet, walletPubkey } = createMockContext();

    const unauth = await request(ctx.app).post('/api/watch').send({
      walletPubkey,
      mint: MINT_THIN,
    });
    expect(unauth.status).toBe(401);

    const unauthPush = await request(ctx.app).post('/api/push/test').send({
      pushToken: 'arbitrary-external-token-12345',
    });
    expect(unauthPush.status).toBe(401);

    // Authenticate session
    const c = await request(ctx.app).post('/api/auth/challenge').send({ walletPubkey });
    const sig = nacl.sign.detached(Buffer.from(c.body.message, 'utf8'), wallet.secretKey);
    const v = await request(ctx.app).post('/api/auth/verify-session').send({
      walletPubkey,
      nonce: c.body.nonce,
      signatureBase64: Buffer.from(sig).toString('base64'),
      pushToken: 'fcm-device-token-123456',
    });
    const sessionToken = v.body.sessionToken as string;

    const createWatch = await request(ctx.app)
      .post('/api/watch')
      .set('x-session-token', sessionToken)
      .send({ walletPubkey, mint: MINT_THIN });
    expect(createWatch.status).toBe(200);
    expect(createWatch.body.watch.thresholdPct).toBe(20);
    expect(createWatch.body.watch.poolAddress).toBe(POOL_THIN);

    const testPush = await request(ctx.app)
      .post('/api/push/test')
      .set('x-session-token', sessionToken)
      .send({ walletPubkey, mint: MINT_THIN });
    expect(testPush.status).toBe(200);
    expect(testPush.body.sent).toBe(true);

    const delWatch = await request(ctx.app)
      .delete(`/api/watch/${MINT_THIN}?wallet=${walletPubkey}`)
      .set('x-session-token', sessionToken);
    expect(delWatch.status).toBe(200);
    expect(delWatch.body.deleted).toBe(true);
  });
});
