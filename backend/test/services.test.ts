import { Keypair } from '@solana/web3.js';
import { describe, expect, it, vi } from 'vitest';
import { OUTPUT_TOKENS, loadConfig } from '../src/config';
import { ExitGuardStore, createDatabase } from '../src/db';
import type { CoinGeckoService } from '../src/services/coingecko';
import { ReservePollerService } from '../src/services/poller';
import type { PushService } from '../src/services/push';
import type { ScannerService } from '../src/services/scanner';
import { SolanaService } from '../src/services/solana';

describe('ExitGuard core services', () => {
  it('poller batches /pools/multi, records snapshots, and triggers -20% alert once per cooldown', async () => {
    const db = createDatabase(':memory:');
    const store = new ExitGuardStore(db);
    const wallet = Keypair.generate().publicKey.toBase58();
    const mint = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
    const pool = '5zpyutJu9ee6jFymDGoK7F6S5Kczqtc9FomP3ueKuyA9';
    const nowIso = new Date().toISOString();

    store.upsertWatchedPool({
      poolAddress: pool,
      mint,
      poolName: 'BONK / SOL',
      reserveUsd: 100_000,
      nowIso,
      source: 'user',
    });
    store.upsertDeviceWatch({
      walletPubkey: wallet,
      pushToken: 'fcm-token-xyz12345',
      mint,
      poolAddress: pool,
      thresholdPct: 20,
      nowIso,
    });

    const coingecko = {
      getPoolsMulti: vi.fn().mockResolvedValue(
        new Map([
          [
            pool,
            {
              address: pool,
              name: 'BONK / SOL',
              reserveInUsd: 78_000, // -22% drop from 100,000 baseline
              poolCreatedAt: '2026-05-01T00:00:00Z',
              baseTokenAddress: mint,
              quoteTokenAddress: 'So11111111111111111111111111111111111111112',
              baseTokenPriceUsd: 0.00001,
              quoteTokenPriceUsd: 100,
            },
          ],
        ])
      ),
    } as unknown as CoinGeckoService;

    const push = {
      sendAlert: vi.fn().mockResolvedValue({
        sent: true,
        provider: 'fcm',
        messageId: 'alert-1',
      }),
    } as unknown as PushService;

    const scanner = {
      scanWallet: vi.fn(),
    } as unknown as ScannerService;

    const config = loadConfig({
      sqlitePath: ':memory:',
      demoWalletPubkey: '',
    });

    const poller = new ReservePollerService(config, store, coingecko, push, scanner);
    const first = await poller.runCycle();
    expect(first.polledPools).toBe(1);
    expect(first.snapshotsRecorded).toBe(1);
    expect(first.alertsTriggered).toBe(1);
    expect(push.sendAlert).toHaveBeenCalledTimes(1);

    // Second cycle inside cooldown should record snapshot but not re-alert
    const second = await poller.runCycle();
    expect(second.snapshotsRecorded).toBe(1);
    expect(second.alertsTriggered).toBe(0);
    expect(push.sendAlert).toHaveBeenCalledTimes(1);

    // Deleting the last watch on a non-demo pool stops polling it
    store.deleteDeviceWatch(wallet, mint);
    expect(store.getPolledPools()).toHaveLength(0);
  });

  it('resets baseline when top pool changes for a mint', () => {
    const db = createDatabase(':memory:');
    const store = new ExitGuardStore(db);
    const wallet = Keypair.generate().publicKey.toBase58();
    const mint = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
    const poolA = 'PoolAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
    const poolB = 'PoolBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB';

    store.upsertWatchedPool({
      poolAddress: poolA,
      mint,
      poolName: 'Token / SOL A',
      reserveUsd: 50_000,
      nowIso: '2026-12-06T00:00:00Z',
      source: 'user',
    });
    store.upsertDeviceWatch({
      walletPubkey: wallet,
      pushToken: 'fcm-token-123456',
      mint,
      poolAddress: poolA,
      thresholdPct: 20,
      nowIso: '2026-12-06T00:00:00Z',
    });

    const { pool, resetBaseline } = store.upsertWatchedPool({
      poolAddress: poolB,
      mint,
      poolName: 'Token / USDC B',
      reserveUsd: 120_000,
      nowIso: '2026-12-06T01:00:00Z',
      source: 'user',
    });

    expect(resetBaseline).toBe(true);
    expect(pool.pool_address).toBe(poolB);
    expect(pool.baseline_reserve_usd).toBe(120_000);
    const watches = store.getWatchesForWallet(wallet);
    expect(watches[0].pool_address).toBe(poolB);
  });

  it('computes exact post-balance delta even when output ATA is newly created', async () => {
    const solana = new SolanaService('https://api.mainnet-beta.solana.com');
    const wallet = Keypair.generate().publicKey.toBase58();
    const inputMint = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';

    vi.spyOn(solana.connection, 'getTransaction').mockResolvedValue({
      slot: 123_456,
      blockTime: 1_796_550_000,
      meta: {
        err: null,
        preTokenBalances: [
          {
            accountIndex: 1,
            mint: inputMint,
            owner: wallet,
            uiTokenAmount: { amount: '5000000', decimals: 6, uiAmount: 5 },
          },
        ],
        postTokenBalances: [
          {
            accountIndex: 1,
            mint: inputMint,
            owner: wallet,
            uiTokenAmount: { amount: '0', decimals: 6, uiAmount: 0 },
          },
          {
            accountIndex: 2,
            mint: OUTPUT_TOKENS.USDC.mint,
            owner: wallet,
            uiTokenAmount: { amount: '1234567', decimals: 6, uiAmount: 1.234567 },
          },
        ],
      },
    } as never);

    const receipt = await solana.verifySwapReceipt({
      signature: '4'.repeat(88),
      walletPubkey: wallet,
      inputMint,
      outputMint: OUTPUT_TOKENS.USDC.mint,
    });

    expect(receipt.status).toBe('confirmed');
    if (receipt.status === 'confirmed') {
      expect(receipt.creditedRaw).toBe('1234567');
      expect(receipt.creditedUi).toBeCloseTo(1.234567, 6);
      expect(receipt.spentRaw).toBe('5000000');
    }
  });
});
