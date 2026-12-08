import { Keypair, PublicKey, TransactionMessage, VersionedTransaction } from '@solana/web3.js';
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

function buildValidMockSwapTxBase64(payer: PublicKey): string {
  const message = new TransactionMessage({
    payerKey: payer,
    recentBlockhash: '11111111111111111111111111111111',
    instructions: [],
  }).compileToV0Message();
  const tx = new VersionedTransaction(message);
  return Buffer.from(tx.serialize()).toString('base64');
}

function createMockContext(opts?: {
  simulateOk?: boolean;
  pushSent?: boolean;
  quoteOutRaw?: string;
  quoteMinOutRaw?: string;
  swapTxBase64?: string;
}) {
  const wallet = Keypair.generate();
  const walletPubkey = wallet.publicKey.toBase58();
  const outRaw = opts?.quoteOutRaw ?? '69000000';
  const minOutRaw = opts?.quoteMinOutRaw ?? '67965000';

  const solana = {
    getLatestSlot: vi.fn().mockResolvedValue(478_150_000),
    getSplHoldings: vi.fn().mockResolvedValue([
      {
        mint: MINT_THIN,
        rawBalance: 100_000_000n,
        spendableRaw: 100_000_000n,
        sourceAccount: 'Ata1111111111111111111111111111111111111111',
        accountCount: 1,
        decimals: 6,
        spendableUi: 100,
        tokenProgram: 'spl',
        isFrozen: false,
      },
      {
        mint: MINT_NO_ROUTE,
        rawBalance: 50_000_000n,
        spendableRaw: 50_000_000n,
        sourceAccount: 'Ata2222222222222222222222222222222222222222',
        accountCount: 1,
        decimals: 6,
        spendableUi: 50,
        tokenProgram: 'spl',
        isFrozen: false,
      },
      {
        mint: MINT_NO_PRICE,
        rawBalance: 25_000_000n,
        spendableRaw: 25_000_000n,
        sourceAccount: 'Ata3333333333333333333333333333333333333333',
        accountCount: 1,
        decimals: 6,
        spendableUi: 25,
        tokenProgram: 'token-2022',
        isFrozen: false,
      },
      {
        mint: MINT_FROZEN,
        rawBalance: 10_000_000n,
        spendableRaw: 0n,
        sourceAccount: null,
        accountCount: 1,
        decimals: 6,
        spendableUi: 0,
        tokenProgram: 'spl',
        isFrozen: true,
      },
    ]),
    simulateVersionedTransaction: vi.fn().mockResolvedValue(
      opts?.simulateOk === false
        ? {
            ok: false,
            err: { InstructionError: [0, 'SlippageExceeded'] },
            unitsConsumed: 55_000,
            logs: ['SlippageExceeded'],
          }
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
          outAmount: outRaw,
          otherAmountThreshold: minOutRaw,
          swapMode: 'ExactIn',
          slippageBps: 150,
          priceImpactPct: '0.31',
        },
        inAmountRaw: '100000000',
        outAmountRaw: outRaw,
        minOutRaw,
        priceImpactPct: 0.31,
        routeLabels: ['Raydium'],
      };
    }),
    buildSwapTransaction: vi.fn().mockResolvedValue({
      swapTransactionBase64: opts?.swapTxBase64 ?? buildValidMockSwapTxBase64(wallet.publicKey),
      lastValidBlockHeight: 480_000_000,
      prioritizationFeeLamports: 5000,
      maxPriorityFeeLamports: 1_000_000,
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

describe('ExitGuards backend API', () => {
  it('returns cached health diagnostics without leaking secrets', async () => {
    const { ctx, solana } = createMockContext();
    const res1 = await request(ctx.app).get('/health');
    const res2 = await request(ctx.app).get('/health');
    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);
    expect(res1.body.service).toBe('exitguards-backend');
    expect(res1.body.solanaSlot).toBe(478_150_000);
    // Second health check within 10s must use cached slot (no extra RPC hit)
    expect(solana.getLatestSlot).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(res1.body)).not.toContain('COINGECKO_API_KEY');
  });

  it('verifies MWA signMessage signatures (raw 64-byte and message||sig) and rejects replays', async () => {
    const { ctx, wallet, walletPubkey } = createMockContext();

    const c1 = await request(ctx.app)
      .post('/api/auth/challenge')
      .send({ walletPubkey });
    expect(c1.status).toBe(200);
    expect(c1.body.message).toContain('ExitGuards Session Verification');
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

    const replay = await request(ctx.app)
      .post('/api/auth/verify-session')
      .send({
        walletPubkey,
        nonce: c1.body.nonce,
        signatureBase64: Buffer.from(sig1).toString('base64'),
      });
    expect(replay.status).toBe(401);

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

    expect((byMint.get(MINT_NO_ROUTE) as Record<string, unknown>).status).toBe('no_route');
    expect((byMint.get(MINT_NO_PRICE) as Record<string, unknown>).status).toBe(
      'missing_reference_price'
    );
    expect((byMint.get(MINT_FROZEN) as Record<string, unknown>).status).toBe('frozen');
  });

  it('strictly enforces reviewed minOutRaw floor and preflight simulation on /api/swap/build', async () => {
    const { ctx, walletPubkey } = createMockContext({
      simulateOk: true,
      quoteOutRaw: '99000000',
      quoteMinOutRaw: '97515000',
    });

    // Missing expectedMinOutRaw must fail validation (400)
    const missingFloor = await request(ctx.app).post('/api/swap/build').send({
      walletPubkey,
      inputMint: MINT_THIN,
      outputMint: 'USDC',
    });
    expect(missingFloor.status).toBe(400);

    // Fresh quote expectedOut (99.0) >= reviewed floor (98.5), BUT fresh minOut (97.515) < 98.5 -> MUST return 409!
    const worseFloor = await request(ctx.app).post('/api/swap/build').send({
      walletPubkey,
      inputMint: MINT_THIN,
      outputMint: 'USDC',
      expectedMinOutRaw: '98500000',
    });
    expect(worseFloor.status).toBe(409);
    expect(worseFloor.body.code).toBe('QUOTE_MOVED_WORSE');

    // Reviewed floor <= fresh minOut succeeds with preflight simulation
    const okRes = await request(ctx.app).post('/api/swap/build').send({
      walletPubkey,
      inputMint: MINT_THIN,
      outputMint: 'USDC',
      expectedMinOutRaw: '97500000',
    });
    expect(okRes.status).toBe(200);
    expect(okRes.body.swapTransactionBase64).toBeTruthy();
    expect(okRes.body.txMessageHash).toMatch(/^[a-f0-9]{64}$/);
    expect(okRes.body.simulation.ok).toBe(true);
    expect(okRes.body.maxPriorityFeeLamports).toBe(1_000_000);

    // Undeserializable / corrupted swap bytes MUST fail with 502 instead of returning txMessageHash: null
    const badTxCtx = createMockContext({
      swapTxBase64: Buffer.from('not-a-valid-versioned-tx').toString('base64'),
    });
    const badTxRes = await request(badTxCtx.ctx.app).post('/api/swap/build').send({
      walletPubkey: badTxCtx.walletPubkey,
      inputMint: MINT_THIN,
      outputMint: 'USDC',
      expectedMinOutRaw: '60000000',
    });
    expect(badTxRes.status).toBe(502);
    expect(badTxRes.body.code).toBe('SWAP_BUILD_FAILED');

    const failCtx = createMockContext({ simulateOk: false });
    const failRes = await request(failCtx.ctx.app).post('/api/swap/build').send({
      walletPubkey: failCtx.walletPubkey,
      inputMint: MINT_THIN,
      outputMint: 'USDC',
      expectedMinOutRaw: '60000000',
    });
    expect(failRes.status).toBe(422);
    expect(failRes.body.code).toBe('SIMULATION_FAILED');
  });

  it('rate-limits /api/holding and resists client-spoofed X-Forwarded-For rotation', async () => {
    const { ctx } = createMockContext();

    // Limit on /api/holding is 30/min; spoofed first XFF entry must NOT bypass it
    // (Express trust proxy=1 trusts ONLY the right-most hop appended by Nginx).
    let rateLimited = false;
    for (let i = 0; i < 35; i++) {
      const res = await request(ctx.app)
        .get(`/api/holding/${MINT_THIN}`)
        .set('X-Forwarded-For', `203.0.113.${i}, 198.51.100.10`);
      if (res.status === 429) {
        rateLimited = true;
        break;
      }
    }
    expect(rateLimited).toBe(true);
  });

  it('requires verified session for watches & remote push and ignores override pushToken on /push/test', async () => {
    const { ctx, wallet, walletPubkey, push } = createMockContext();

    const unauthWatch = await request(ctx.app).post('/api/watch').send({
      walletPubkey,
      mint: MINT_THIN,
    });
    expect(unauthWatch.status).toBe(401);

    const unauthPush = await request(ctx.app).post('/api/push/test').send({
      walletPubkey,
    });
    expect(unauthPush.status).toBe(401);

    const c = await request(ctx.app).post('/api/auth/challenge').send({ walletPubkey });
    const sig = nacl.sign.detached(Buffer.from(c.body.message, 'utf8'), wallet.secretKey);
    const v = await request(ctx.app).post('/api/auth/verify-session').send({
      walletPubkey,
      nonce: c.body.nonce,
      signatureBase64: Buffer.from(sig).toString('base64'),
      pushToken: 'registered-session-fcm-token',
    });
    const sessionToken = v.body.sessionToken as string;

    const createWatch = await request(ctx.app)
      .post('/api/watch')
      .set('x-session-token', sessionToken)
      .send({ walletPubkey, mint: MINT_THIN });
    expect(createWatch.status).toBe(200);
    expect(createWatch.body.watch.thresholdPct).toBe(20);
    expect(createWatch.body.watch.baselineReserveUsd).toBe(50_000);

    // Attempt to pass a different pushToken in /push/test — backend MUST still send ONLY to session's registered token
    const testPush = await request(ctx.app)
      .post('/api/push/test')
      .set('x-session-token', sessionToken)
      .send({
        walletPubkey,
        mint: MINT_THIN,
        pushToken: 'attacker-arbitrary-token-99999',
      });
    expect(testPush.status).toBe(200);
    expect(push.sendAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        pushToken: 'registered-session-fcm-token',
        title: 'Test Alert: ExitGuards Push Active',
        data: expect.objectContaining({
          mint: MINT_THIN,
          wallet: walletPubkey,
          url: `exitguards://holding/${MINT_THIN}?wallet=${walletPubkey}`,
        }),
      })
    );

    const delWatch = await request(ctx.app)
      .delete(`/api/watch/${MINT_THIN}?wallet=${walletPubkey}`)
      .set('x-session-token', sessionToken);
    expect(delWatch.status).toBe(200);
    expect(delWatch.body.deleted).toBe(true);
  });

  it('syncs rotated FCM push tokens per installation without hijacking other devices, and enforces auth & session expiry', async () => {
    const { ctx, wallet, walletPubkey, push } = createMockContext();

    // Unauthenticated request with invalid body MUST return 401 (auth checked before body validation)
    const unauthBadBody = await request(ctx.app)
      .post('/api/auth/push-token')
      .send({ pushToken: 'bad' });
    expect(unauthBadBody.status).toBe(401);

    // Sign in Device A (initially without push token) and register watch
    const cA = await request(ctx.app).post('/api/auth/challenge').send({ walletPubkey });
    const sigA = nacl.sign.detached(Buffer.from(cA.body.message, 'utf8'), wallet.secretKey);
    const vA = await request(ctx.app).post('/api/auth/verify-session').send({
      walletPubkey,
      nonce: cA.body.nonce,
      signatureBase64: Buffer.from(sigA).toString('base64'),
      pushToken: null,
    });
    const sessionA = vA.body.sessionToken as string;
    expect(vA.body.pushRegistered).toBe(false);

    // Invalid body with valid session returns 400
    const authBadBody = await request(ctx.app)
      .post('/api/auth/push-token')
      .set('x-session-token', sessionA)
      .send({ pushToken: 'short' });
    expect(authBadBody.status).toBe(400);

    // Sync Device A via x-session-token and create watch
    const syncA = await request(ctx.app)
      .post('/api/auth/push-token')
      .set('x-session-token', sessionA)
      .send({ pushToken: 'device-a-fcm-token-11111' });
    expect(syncA.status).toBe(200);
    expect(syncA.body.pushRegistered).toBe(true);

    await request(ctx.app)
      .post('/api/watch')
      .set('x-session-token', sessionA)
      .send({ walletPubkey, mint: MINT_THIN });
    expect(ctx.store.getWatchesForWallet(walletPubkey)[0].push_token).toBe(
      'device-a-fcm-token-11111'
    );

    // Sign in Device B on the SAME wallet
    const cB = await request(ctx.app).post('/api/auth/challenge').send({ walletPubkey });
    const sigB = nacl.sign.detached(Buffer.from(cB.body.message, 'utf8'), wallet.secretKey);
    const vB = await request(ctx.app).post('/api/auth/verify-session').send({
      walletPubkey,
      nonce: cB.body.nonce,
      signatureBase64: Buffer.from(sigB).toString('base64'),
      pushToken: 'device-b-fcm-token-11111',
    });
    const sessionB = vB.body.sessionToken as string;

    // Rotate Device B via Authorization: Bearer — MUST NOT overwrite Device A's watch or session!
    const syncB = await request(ctx.app)
      .post('/api/auth/push-token')
      .set('Authorization', `Bearer ${sessionB}`)
      .send({ pushToken: 'device-b-fcm-token-22222' });
    expect(syncB.status).toBe(200);

    expect(ctx.store.getDeviceSession(sessionA)?.push_token).toBe('device-a-fcm-token-11111');
    expect(ctx.store.getDeviceSession(sessionB)?.push_token).toBe('device-b-fcm-token-22222');
    expect(ctx.store.getWatchesForWallet(walletPubkey)[0].push_token).toBe(
      'device-a-fcm-token-11111'
    );
    expect(ctx.store.getActivePushTokensForWallet(walletPubkey).sort()).toEqual([
      'device-a-fcm-token-11111',
      'device-b-fcm-token-22222',
    ]);

    // Rotating Device A replaces ONLY Device A's token
    const rotateA = await request(ctx.app)
      .post('/api/auth/push-token')
      .set('x-session-token', sessionA)
      .send({ pushToken: 'device-a-fcm-token-22222' });
    expect(rotateA.status).toBe(200);
    expect(ctx.store.getWatchesForWallet(walletPubkey)[0].push_token).toBe(
      'device-a-fcm-token-22222'
    );
    expect(ctx.store.getDeviceSession(sessionB)?.push_token).toBe('device-b-fcm-token-22222');

    // /api/push/test for Device A sends to Device A's rotated token
    const testPushA = await request(ctx.app)
      .post('/api/push/test')
      .set('x-session-token', sessionA)
      .send({ walletPubkey, mint: MINT_THIN });
    expect(testPushA.status).toBe(200);
    expect(push.sendAlert).toHaveBeenLastCalledWith(
      expect.objectContaining({
        pushToken: 'device-a-fcm-token-22222',
      })
    );

    // Expired session & blank-expiry legacy session MUST be rejected with 401
    const pastIso = new Date(Date.now() - 1_000).toISOString();
    ctx.store.createDeviceSession({
      sessionToken: 'expired-session-token-123456',
      walletPubkey,
      pushToken: 'old-token-1234567890',
      nowIso: pastIso,
      expiresAt: pastIso,
    });
    const expiredRes = await request(ctx.app)
      .post('/api/auth/push-token')
      .set('x-session-token', 'expired-session-token-123456')
      .send({ pushToken: 'cannot-update-expired-token' });
    expect(expiredRes.status).toBe(401);

    ctx.store.db
      .prepare(
        "INSERT INTO device_sessions (session_token, wallet_pubkey, push_token, verified_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, '', ?)"
      )
      .run('blank-expiry-session-123456', walletPubkey, null, pastIso, pastIso);
    const blankRes = await request(ctx.app)
      .post('/api/auth/push-token')
      .set('x-session-token', 'blank-expiry-session-123456')
      .send({ pushToken: 'cannot-update-blank-expiry' });
    expect(blankRes.status).toBe(401);
  });

  it('enforces logout revocation, watch privacy, strict swap amount validation, and intent-backed verification', async () => {
    const { ctx, wallet, walletPubkey } = createMockContext();

    // Unauthenticated GET /api/watch must return 401
    const unauthList = await request(ctx.app).get(`/api/watch?wallet=${walletPubkey}`);
    expect(unauthList.status).toBe(401);

    // Sign in and register a watch
    const c = await request(ctx.app).post('/api/auth/challenge').send({ walletPubkey });
    const sig = nacl.sign.detached(Buffer.from(c.body.message, 'utf8'), wallet.secretKey);
    const v = await request(ctx.app).post('/api/auth/verify-session').send({
      walletPubkey,
      nonce: c.body.nonce,
      signatureBase64: Buffer.from(sig).toString('base64'),
      pushToken: 'shared-device-fcm-token-9999',
    });
    expect(v.status).toBe(200);
    expect(v.body.expiresAt).toBeTruthy();
    const sessionToken = v.body.sessionToken as string;

    await request(ctx.app)
      .post('/api/watch')
      .set('x-session-token', sessionToken)
      .send({ walletPubkey, mint: MINT_THIN });

    // Authenticated GET /api/watch succeeds
    const authList = await request(ctx.app)
      .get(`/api/watch?wallet=${walletPubkey}`)
      .set('x-session-token', sessionToken);
    expect(authList.status).toBe(200);
    expect(authList.body.watches).toHaveLength(1);

    // POST /api/auth/logout revokes session and clears device push token on watches
    const logoutRes = await request(ctx.app)
      .post('/api/auth/logout')
      .set('x-session-token', sessionToken);
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.body.revoked).toBe(true);
    expect(ctx.store.getDeviceSession(sessionToken)).toBeUndefined();
    expect(ctx.store.getWatchesForWallet(walletPubkey)[0].push_token).toBeNull();

    // GET /api/holding/:mint returns outputPriceUsd
    const holdingRes = await request(ctx.app).get(
      `/api/holding/${MINT_THIN}?wallet=${walletPubkey}&outputMint=USDC`
    );
    expect(holdingRes.status).toBe(200);
    expect(holdingRes.body.outputPriceUsd).toBe(1);

    // POST /api/swap/build rejects amountRaw = "0" (400) and amountRaw > spendableRaw (409 BALANCE_CHANGED)
    const zeroAmount = await request(ctx.app).post('/api/swap/build').send({
      walletPubkey,
      inputMint: MINT_THIN,
      outputMint: 'USDC',
      amountRaw: '0',
      expectedMinOutRaw: '60000000',
    });
    expect(zeroAmount.status).toBe(400);

    const tooMuch = await request(ctx.app).post('/api/swap/build').send({
      walletPubkey,
      inputMint: MINT_THIN,
      outputMint: 'USDC',
      amountRaw: '200000000',
      expectedMinOutRaw: '60000000',
    });
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.body.code).toBe('BALANCE_CHANGED');

    // POST /api/swap/verify without a recorded swap intent returns 'unverified' (never 'confirmed')
    const unverifiedNoIntent = await request(ctx.app).post('/api/swap/verify').send({
      signature: '5'.repeat(88),
      walletPubkey,
      inputMint: MINT_THIN,
      outputMint: 'USDC',
    });
    expect(unverifiedNoIntent.status).toBe(200);
    expect(unverifiedNoIntent.body.status).toBe('unverified');
  });

  it('serves the static landing page and MWA favicon at root', async () => {
    const { ctx } = createMockContext();
    const indexRes = await request(ctx.app).get('/');
    expect(indexRes.status).toBe(200);
    expect(indexRes.text).toContain('Exit Guards');

    const iconRes = await request(ctx.app).get('/favicon.ico');
    expect(iconRes.status).toBe(200);

    const readmeRes = await request(ctx.app).get('/README.md');
    expect(readmeRes.status).toBe(404);
  });
});
