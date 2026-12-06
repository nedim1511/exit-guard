import type { AppConfig } from '../config';
import type { ExitGuardStore } from '../db';
import { CoinGeckoService } from './coingecko';
import { PushService } from './push';
import type { ScannerService } from './scanner';

export interface PollCycleSummary {
  polledPools: number;
  snapshotsRecorded: number;
  alertsTriggered: number;
}

export class ReservePollerService {
  private timer: NodeJS.Timeout | null = null;
  private isRunning = false;
  private demoSeeded = false;

  constructor(
    private readonly config: AppConfig,
    private readonly store: ExitGuardStore,
    private readonly coingecko: CoinGeckoService,
    private readonly push: PushService,
    private readonly scanner: ScannerService
  ) {}

  start(): void {
    if (this.timer) return;

    void this.runCycle().catch((err) => {
      console.warn('[poller] initial cycle failed:', err instanceof Error ? err.message : err);
    });

    this.timer = setInterval(() => {
      void this.runCycle().catch((err) => {
        console.warn('[poller] cycle failed:', err instanceof Error ? err.message : err);
      });
    }, this.config.pollIntervalMs);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async ensureDemoPoolsSeeded(): Promise<void> {
    if (this.demoSeeded || !this.config.demoWalletPubkey) return;
    try {
      await this.scanner.scanWallet({
        walletPubkey: this.config.demoWalletPubkey,
        outputSymbol: 'USDC',
        isDemo: true,
      });
      this.demoSeeded = true;
    } catch (err) {
      console.warn(
        '[poller] demo wallet pool seed failed:',
        err instanceof Error ? err.message : err
      );
    }
  }

  async runCycle(): Promise<PollCycleSummary> {
    if (this.isRunning) {
      return { polledPools: 0, snapshotsRecorded: 0, alertsTriggered: 0 };
    }
    this.isRunning = true;

    try {
      await this.ensureDemoPoolsSeeded();
      const watchedPools = this.store.getPolledPools();
      if (watchedPools.length === 0) {
        return { polledPools: 0, snapshotsRecorded: 0, alertsTriggered: 0 };
      }

      const poolByAddress = new Map(
        watchedPools.map((pool) => [pool.pool_address, pool])
      );
      const poolData = await this.coingecko.getPoolsMulti(
        watchedPools.map((p) => p.pool_address)
      );

      const now = new Date();
      const nowIso = now.toISOString();
      let snapshotsRecorded = 0;
      let alertsTriggered = 0;

      for (const [poolAddress, info] of poolData) {
        const poolRow = poolByAddress.get(poolAddress);
        if (!poolRow) continue;

        const priceUsd =
          info.baseTokenAddress === poolRow.mint
            ? info.baseTokenPriceUsd
            : info.quoteTokenAddress === poolRow.mint
              ? info.quoteTokenPriceUsd
              : info.baseTokenPriceUsd;

        this.store.upsertWatchedPool({
          poolAddress,
          mint: poolRow.mint,
          poolName: info.name,
          reserveUsd: info.reserveInUsd,
          nowIso,
          source: (poolRow.source as 'user' | 'demo' | 'scan') || 'scan',
        });

        this.store.recordSnapshot({
          poolAddress,
          reserveUsd: info.reserveInUsd,
          priceUsd,
          capturedAt: nowIso,
        });
        snapshotsRecorded += 1;

        const baseline = poolRow.baseline_reserve_usd;
        if (baseline <= 0) continue;
        const dropPct = ((baseline - info.reserveInUsd) / baseline) * 100;

        const watches = this.store.getWatchesForPool(poolAddress);
        for (const watch of watches) {
          if (dropPct < watch.threshold_pct) continue;
          if (watch.last_alerted_at) {
            const elapsedMs = now.getTime() - new Date(watch.last_alerted_at).getTime();
            if (elapsedMs < this.config.alertCooldownMs) continue;
          }

          const roundedDrop = Math.round(dropPct * 10) / 10;
          const poolLabel = info.name || poolRow.pool_name || poolRow.mint.slice(0, 6);
          const pushResult = watch.push_token
            ? await this.push.sendAlert({
                pushToken: watch.push_token,
                title: `ExitGuard Alert: ${poolLabel}`,
                body: `Pinned pool USD reserve fell ${roundedDrop}% since baseline.`,
                data: {
                  mint: watch.mint,
                  poolAddress,
                  dropPct: String(roundedDrop),
                  url: `exitguard://holding/${watch.mint}`,
                },
              })
            : { sent: false, provider: 'unconfigured' as const, reason: 'No push token registered' };

          this.store.markWatchAlerted(watch.id, nowIso);
          this.store.recordAlertEvent({
            walletPubkey: watch.wallet_pubkey,
            mint: watch.mint,
            poolAddress,
            dropPct: roundedDrop,
            baselineReserveUsd: baseline,
            currentReserveUsd: info.reserveInUsd,
            pushStatus: pushResult.sent ? `sent:${pushResult.provider}` : `skipped:${pushResult.reason ?? 'unknown'}`,
            createdAt: nowIso,
          });
          alertsTriggered += 1;
        }
      }

      return {
        polledPools: poolData.size,
        snapshotsRecorded,
        alertsTriggered,
      };
    } finally {
      this.isRunning = false;
    }
  }
}
