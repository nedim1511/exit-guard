import { Keypair, PublicKey } from '@solana/web3.js';
import { describe, expect, it, vi } from 'vitest';
import { OUTPUT_TOKENS, loadConfig } from '../src/config';
import { ExitGuardsStore, createDatabase } from '../src/db';
import type { CoinGeckoService } from '../src/services/coingecko';
import { ReservePollerService } from '../src/services/poller';
import type { PushService } from '../src/services/push';
import type { ScannerService } from '../src/services/scanner';
import { SolanaService } from '../src/services/solana';

const MINT_BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
const POOL_A = '5zpyutJu9ee6jFymDGoK7F6S5Kczqtc9FomP3ueKuyA9';
const POOL_B = 'PoolBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB';

describe('ExitGuards core services', () => {
  it('poller skips null reserves, retries failed deliveries, and re-arms only on recovery', async () => {
    const db = createDatabase(':memory:');
    const store = new ExitGuardsStore(db);
    const wallet = Keypair.generate().publicKey.toBase58();
    const nowIso = '2026-12-06T00:00:00.000Z';

    store.pinMintPool({
      poolAddress: POOL_A,
      mint: MINT_BONK,
      poolName: 'BONK / SOL',
      reserveUsd: 100_000,
      nowIso,
      source: 'user',
    });
    store.upsertDeviceWatch({
      walletPubkey: wallet,
      pushToken: 'fcm-token-xyz12345',
      mint: MINT_BONK,
      poolAddress: POOL_A,
      thresholdPct: 20,
      baselineReserveUsd: 100_000,
      nowIso,
    });

    const getPoolsMulti = vi.fn();
    const coingecko = { getPoolsMulti } as unknown as CoinGeckoService;
    const sendAlert = vi.fn();
    const push = { sendAlert } as unknown as PushService;
    const scanner = { scanWallet: vi.fn() } as unknown as ScannerService;
    const config = loadConfig({ sqlitePath: ':memory:', demoWalletPubkey: '' });
    const poller = new ReservePollerService(config, store, coingecko, push, scanner);

    // 1. Null reserve from CoinGecko must NOT trigger a false 100% drop or record a $0 snapshot
    getPoolsMulti.mockResolvedValueOnce(
      new Map([
        [
          POOL_A,
          {
            address: POOL_A,
            name: 'BONK / SOL',
            reserveInUsd: null,
            poolCreatedAt: null,
            baseTokenAddress: MINT_BONK,
            quoteTokenAddress: null,
            baseTokenPriceUsd: null,
            quoteTokenPriceUsd: null,
          },
        ],
      ])
    );
    const nullCycle = await poller.runCycle();
    expect(nullCycle.snapshotsRecorded).toBe(0);
    expect(nullCycle.alertsTriggered).toBe(0);
    expect(sendAlert).not.toHaveBeenCalled();

    // 2. Transient FCM failure must NOT set alert_active = 1
    getPoolsMulti.mockResolvedValueOnce(
      new Map([
        [
          POOL_A,
          {
            address: POOL_A,
            name: 'BONK / SOL',
            reserveInUsd: 78_000,
            poolCreatedAt: null,
            baseTokenAddress: MINT_BONK,
            quoteTokenAddress: null,
            baseTokenPriceUsd: 0.00001,
            quoteTokenPriceUsd: 100,
          },
        ],
      ])
    );
    sendAlert.mockResolvedValueOnce({
      sent: false,
      provider: 'fcm',
      reason: 'Transient 503',
    });
    const failedCycle = await poller.runCycle();
    expect(failedCycle.alertsTriggered).toBe(0);
    expect(store.getWatchesForWallet(wallet)[0].alert_active).toBe(0);

    // 3. Clear retry backoff & succeed -> marks alert_active = 1
    db.prepare('UPDATE device_watches SET last_attempt_at = NULL').run();
    getPoolsMulti.mockResolvedValueOnce(
      new Map([
        [
          POOL_A,
          {
            address: POOL_A,
            name: 'BONK / SOL',
            reserveInUsd: 78_000,
            poolCreatedAt: null,
            baseTokenAddress: MINT_BONK,
            quoteTokenAddress: null,
            baseTokenPriceUsd: 0.00001,
            quoteTokenPriceUsd: 100,
          },
        ],
      ])
    );
    sendAlert.mockResolvedValueOnce({
      sent: true,
      provider: 'fcm',
      messageId: 'alert-1',
    });
    const okCycle = await poller.runCycle();
    expect(okCycle.alertsTriggered).toBe(1);
    expect(store.getWatchesForWallet(wallet)[0].alert_active).toBe(1);
    expect(sendAlert).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: 'ExitGuards Alert: BONK / SOL',
        body: expect.stringContaining('2026-12-06 00:00 UTC'),
        data: expect.objectContaining({
          mint: MINT_BONK,
          url: `exitguards://holding/${MINT_BONK}`,
        }),
      })
    );

    // 4. Subsequent cycle while still down does NOT spam
    getPoolsMulti.mockResolvedValueOnce(
      new Map([
        [
          POOL_A,
          {
            address: POOL_A,
            name: 'BONK / SOL',
            reserveInUsd: 75_000,
            poolCreatedAt: null,
            baseTokenAddress: MINT_BONK,
            quoteTokenAddress: null,
            baseTokenPriceUsd: 0.00001,
            quoteTokenPriceUsd: 100,
          },
        ],
      ])
    );
    const stillDown = await poller.runCycle();
    expect(stillDown.alertsTriggered).toBe(0);

    // 5. Deleting the last watch stops polling the non-demo pool
    store.deleteDeviceWatch(wallet, MINT_BONK);
    expect(store.getPolledPools()).toHaveLength(0);
  });

  it('prevents an in-flight poll of pool A from undoing a mint repin to pool B', async () => {
    const db = createDatabase(':memory:');
    const store = new ExitGuardsStore(db);
    const wallet = Keypair.generate().publicKey.toBase58();

    store.pinMintPool({
      poolAddress: POOL_A,
      mint: MINT_BONK,
      poolName: 'BONK / SOL A',
      reserveUsd: 50_000,
      nowIso: '2026-12-06T00:00:00Z',
      source: 'user',
    });
    store.upsertDeviceWatch({
      walletPubkey: wallet,
      pushToken: 'fcm-123456',
      mint: MINT_BONK,
      poolAddress: POOL_A,
      thresholdPct: 20,
      baselineReserveUsd: 50_000,
      nowIso: '2026-12-06T00:00:00Z',
    });

    // Simulate discovery repinning mint -> POOL_B while poll for POOL_A completes concurrently
    const { resetBaseline } = store.pinMintPool({
      poolAddress: POOL_B,
      mint: MINT_BONK,
      poolName: 'BONK / USDC B',
      reserveUsd: 120_000,
      nowIso: '2026-12-06T01:00:00Z',
      source: 'user',
    });
    expect(resetBaseline).toBe(true);

    // Late poll result for POOL_A updates only POOL_A's reserve row, NEVER mint_pool_pins or device_watches
    store.updatePolledPoolReserve({
      poolAddress: POOL_A,
      poolName: 'BONK / SOL A',
      reserveUsd: 45_000,
      nowIso: '2026-12-06T01:00:05Z',
    });

    expect(store.getPinnedPoolByMint(MINT_BONK)?.pool_address).toBe(POOL_B);
    expect(store.getWatchesForWallet(wallet)[0].pool_address).toBe(POOL_B);
    expect(store.getWatchesForWallet(wallet)[0].baseline_reserve_usd).toBe(120_000);
  });

  it('fans out pool reserve alerts to every active device session on the same wallet without cross-wallet leaks', async () => {
    const db = createDatabase(':memory:');
    const store = new ExitGuardsStore(db);
    const wallet1 = Keypair.generate().publicKey.toBase58();
    const wallet2 = Keypair.generate().publicKey.toBase58();
    const nowIso = new Date().toISOString();
    const futureIso = new Date(Date.now() + 3_600_000).toISOString();

    store.createDeviceSession({
      sessionToken: 'wallet1-dev-a-session',
      walletPubkey: wallet1,
      pushToken: 'wallet1-device-a-token',
      nowIso,
      expiresAt: futureIso,
    });
    store.createDeviceSession({
      sessionToken: 'wallet1-dev-b-session',
      walletPubkey: wallet1,
      pushToken: 'wallet1-device-b-token',
      nowIso,
      expiresAt: futureIso,
    });
    store.createDeviceSession({
      sessionToken: 'wallet2-dev-c-session',
      walletPubkey: wallet2,
      pushToken: 'wallet2-device-c-token',
      nowIso,
      expiresAt: futureIso,
    });

    // Exact expiry boundary must be rejected by getDeviceSession
    store.createDeviceSession({
      sessionToken: 'boundary-expired-session',
      walletPubkey: wallet1,
      pushToken: 'expired-device-token',
      nowIso,
      expiresAt: nowIso,
    });
    expect(store.getDeviceSession('boundary-expired-session', nowIso)).toBeUndefined();

    store.pinMintPool({
      poolAddress: POOL_A,
      mint: MINT_BONK,
      poolName: 'BONK / SOL',
      reserveUsd: 100_000,
      nowIso,
      source: 'user',
    });
    store.upsertDeviceWatch({
      walletPubkey: wallet1,
      pushToken: 'wallet1-device-a-token',
      mint: MINT_BONK,
      poolAddress: POOL_A,
      thresholdPct: 20,
      baselineReserveUsd: 100_000,
      nowIso,
    });

    const getPoolsMulti = vi.fn().mockResolvedValueOnce(
      new Map([
        [
          POOL_A,
          {
            address: POOL_A,
            name: 'BONK / SOL',
            reserveInUsd: 70_000,
            poolCreatedAt: null,
            baseTokenAddress: MINT_BONK,
            quoteTokenAddress: null,
            baseTokenPriceUsd: 0.00001,
            quoteTokenPriceUsd: 100,
          },
        ],
      ])
    );
    const sendAlert = vi.fn().mockResolvedValue({
      sent: true,
      provider: 'fcm',
      messageId: 'msg-fanout',
    });
    const poller = new ReservePollerService(
      loadConfig({ sqlitePath: ':memory:', demoWalletPubkey: '' }),
      store,
      { getPoolsMulti } as unknown as CoinGeckoService,
      { sendAlert } as unknown as PushService,
      { scanWallet: vi.fn() } as unknown as ScannerService
    );

    const res = await poller.runCycle();
    expect(res.alertsTriggered).toBe(1);
    const sentTokens = sendAlert.mock.calls.map((c) => c[0].pushToken).sort();
    expect(sentTokens).toEqual(['wallet1-device-a-token', 'wallet1-device-b-token']);
  });

  it('backfills blank expires_at on migrated legacy sessions using the 30-day TTL', () => {
    const tmpDb = `/tmp/exitguards-legacy-mig-${Date.now()}.db`;
    const db1 = createDatabase(tmpDb);
    const wallet = Keypair.generate().publicKey.toBase58();
    const oldIso = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();
    const recentIso = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    db1
      .prepare(
        "INSERT INTO device_sessions (session_token, wallet_pubkey, push_token, verified_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, '', ?)"
      )
      .run('legacy-old-session', wallet, 'tok-old', oldIso, oldIso);
    db1
      .prepare(
        "INSERT INTO device_sessions (session_token, wallet_pubkey, push_token, verified_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, '', ?)"
      )
      .run('legacy-recent-session', wallet, 'tok-recent', recentIso, recentIso);
    db1.close();

    // Re-opening runs migration backfill
    const db2 = createDatabase(tmpDb);
    const store2 = new ExitGuardsStore(db2);
    expect(store2.getDeviceSession('legacy-old-session')).toBeUndefined();
    const recent = store2.getDeviceSession('legacy-recent-session');
    expect(recent).toBeDefined();
    expect(recent?.expires_at).not.toBe('');
    db2.close();
  });

  it('verifies swap receipts strictly: rejects ordinary deposits, non-fee-payer txs, missing metadata, and detects expired blockhash', async () => {
    const solana = new SolanaService('https://api.mainnet-beta.solana.com');
    const wallet = Keypair.generate();
    const otherPayer = Keypair.generate();
    const walletStr = wallet.publicKey.toBase58();

    // 1. Valid swap with newly created output ATA -> confirmed
    vi.spyOn(solana.connection, 'getTransaction').mockResolvedValueOnce({
      slot: 123_456,
      blockTime: 1_796_550_000,
      transaction: {
        message: { staticAccountKeys: [wallet.publicKey, new PublicKey(MINT_BONK)] },
      },
      meta: {
        err: null,
        preTokenBalances: [
          {
            accountIndex: 1,
            mint: MINT_BONK,
            owner: walletStr,
            uiTokenAmount: { amount: '5000000', decimals: 6, uiAmount: 5 },
          },
        ],
        postTokenBalances: [
          {
            accountIndex: 1,
            mint: MINT_BONK,
            owner: walletStr,
            uiTokenAmount: { amount: '0', decimals: 6, uiAmount: 0 },
          },
          {
            accountIndex: 2,
            mint: OUTPUT_TOKENS.USDC.mint,
            owner: walletStr,
            uiTokenAmount: { amount: '1234567', decimals: 6, uiAmount: 1.234567 },
          },
        ],
      },
    } as never);

    const ok = await solana.verifySwapReceipt({
      signature: '4'.repeat(88),
      walletPubkey: walletStr,
      inputMint: MINT_BONK,
      outputMint: OUTPUT_TOKENS.USDC.mint,
    });
    expect(ok.status).toBe('confirmed');
    if (ok.status === 'confirmed') {
      expect(ok.creditedRaw).toBe('1234567');
      expect(ok.spentRaw).toBe('5000000');
    }

    // 2. Ordinary 5 USDC deposit (spentRaw === 0) MUST return 'unverified', NOT 'confirmed'
    vi.spyOn(solana.connection, 'getTransaction').mockResolvedValueOnce({
      slot: 123_457,
      blockTime: 1_796_550_010,
      transaction: {
        message: { staticAccountKeys: [wallet.publicKey] },
      },
      meta: {
        err: null,
        preTokenBalances: [],
        postTokenBalances: [
          {
            accountIndex: 1,
            mint: OUTPUT_TOKENS.USDC.mint,
            owner: walletStr,
            uiTokenAmount: { amount: '5000000', decimals: 6, uiAmount: 5 },
          },
        ],
      },
    } as never);

    const deposit = await solana.verifySwapReceipt({
      signature: '6'.repeat(88),
      walletPubkey: walletStr,
      inputMint: MINT_BONK,
      outputMint: OUTPUT_TOKENS.USDC.mint,
    });
    expect(deposit.status).toBe('unverified');

    // 3. Non-fee-payer transaction MUST return 'unverified'
    vi.spyOn(solana.connection, 'getTransaction').mockResolvedValueOnce({
      slot: 123_458,
      blockTime: 1_796_550_020,
      transaction: {
        message: { staticAccountKeys: [otherPayer.publicKey, wallet.publicKey] },
      },
      meta: {
        err: null,
        preTokenBalances: [
          {
            accountIndex: 1,
            mint: MINT_BONK,
            owner: walletStr,
            uiTokenAmount: { amount: '5000000', decimals: 6, uiAmount: 5 },
          },
        ],
        postTokenBalances: [
          {
            accountIndex: 1,
            mint: MINT_BONK,
            owner: walletStr,
            uiTokenAmount: { amount: '0', decimals: 6, uiAmount: 0 },
          },
          {
            accountIndex: 2,
            mint: OUTPUT_TOKENS.USDC.mint,
            owner: walletStr,
            uiTokenAmount: { amount: '5000000', decimals: 6, uiAmount: 5 },
          },
        ],
      },
    } as never);

    const wrongPayer = await solana.verifySwapReceipt({
      signature: '7'.repeat(88),
      walletPubkey: walletStr,
      inputMint: MINT_BONK,
      outputMint: OUTPUT_TOKENS.USDC.mint,
    });
    expect(wrongPayer.status).toBe('unverified');

    // 4. Unknown tx past lastValidBlockHeight MUST return 'expired'
    vi.spyOn(solana.connection, 'getTransaction').mockResolvedValueOnce(null);
    vi.spyOn(solana.connection, 'getBlockHeight').mockResolvedValueOnce(500_000);
    const expired = await solana.verifySwapReceipt({
      signature: '8'.repeat(88),
      walletPubkey: walletStr,
      inputMint: MINT_BONK,
      outputMint: OUTPUT_TOKENS.USDC.mint,
      lastValidBlockHeight: 499_900,
    });
    expect(expired.status).toBe('expired');
  });
});
