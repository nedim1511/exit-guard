import type { AppConfig } from '../config';
import type { ExitGuardsStore } from '../db';
import { CoinGeckoService } from './coingecko';
import { PushService } from './push';
import type { ScannerService } from './scanner';

export interface PollCycleSummary {
  polledPools: number;
  snapshotsRecorded: number;
  alertsTriggered: number;
}

const FAILED_DELIVERY_RETRY_BACKOFF_MS = 5 * 60 * 1000; // 5 minutes
const REARM_HYSTERESIS_PCT = 2; // Re-arm once reserve recovers above -(threshold - 2)%

export class ReservePollerService {
  private timer: NodeJS.Timeout | null = null;
  private isRunning = false;
  private demoSeeded = false;
  private cycleCount = 0;

  constructor(
    private readonly config: AppConfig,
    private readonly store: ExitGuardsStore,
    private readonly coingecko: CoinGeckoService,
    private readonly push: PushService,
    private readonly scanner: ScannerService
  ) {}

  start(): void {
    if (this.timer) return;

    void this.runCycle().catch((err) => {
      console.warn(
        '[poller] initial cycle failed:',
        err instanceof Error ? err.message : err
      );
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
      this.cycleCount += 1;
      if (this.cycleCount % 60 === 1) {
        this.store.pruneOldRecords();
      }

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

        // Skip missing/null reserve samples instead of treating them as a 100% drop.
        if (info.reserveInUsd === null || !Number.isFinite(info.reserveInUsd)) {
          continue;
        }

        const priceUsd =
          poolRow.sample_mint && info.baseTokenAddress === poolRow.sample_mint
            ? info.baseTokenPriceUsd
            : poolRow.sample_mint && info.quoteTokenAddress === poolRow.sample_mint
              ? info.quoteTokenPriceUsd
              : info.baseTokenPriceUsd;

        // Poller ONLY updates observed reserve on the pool row — never overwrites mint pins.
        const updated = this.store.updatePolledPoolReserve({
          poolAddress,
          poolName: info.name,
          reserveUsd: info.reserveInUsd,
          nowIso,
        });
        if (!updated) continue;

        this.store.recordSnapshot({
          poolAddress,
          reserveUsd: info.reserveInUsd,
          priceUsd,
          capturedAt: nowIso,
        });
        snapshotsRecorded += 1;

        const watches = this.store.getWatchesForPool(poolAddress);
        for (const watch of watches) {
          const baseline =
            watch.baseline_reserve_usd > 0
              ? watch.baseline_reserve_usd
              : poolRow.baseline_reserve_usd;
          const baselineAt = watch.baseline_at || poolRow.baseline_at;
          if (baseline <= 0) continue;

          const dropPct = ((baseline - info.reserveInUsd) / baseline) * 100;

          // Re-arm alert once pool reserve recovers above hysteresis threshold,
          // including partially-delivered episodes where alert_active remained 0.
          if (dropPct < watch.threshold_pct) {
            if (dropPct < Math.max(0, watch.threshold_pct - REARM_HYSTERESIS_PCT)) {
              const hasEpisodeState =
                watch.alert_active === 1 ||
                this.store.getWatchEpisodeDeliveries(
                  watch.id,
                  poolAddress,
                  watch.baseline_at
                ).length > 0;
              if (hasEpisodeState) {
                this.store.rearmWatchAlert(watch.id, poolAddress, watch.baseline_at);
              }
            }
            continue;
          }

          // Already delivered to all active devices for this drawdown episode
          if (watch.alert_active === 1) {
            continue;
          }

          const episodeDeliveries = this.store.getWatchEpisodeDeliveries(
            watch.id,
            poolAddress,
            watch.baseline_at
          );
          const deliveryByToken = new Map(
            episodeDeliveries.map((d) => [d.push_token, d])
          );

          // Enforce configured alert cooldown between distinct drawdown episodes
          if (
            episodeDeliveries.length === 0 &&
            watch.last_alerted_at &&
            this.config.alertCooldownMs > 0
          ) {
            const sinceLastAlert =
              now.getTime() - new Date(watch.last_alerted_at).getTime();
            if (sinceLastAlert < this.config.alertCooldownMs) {
              continue;
            }
          }

          const sessionTokens = this.store.getActivePushTokensForWallet(
            watch.wallet_pubkey,
            nowIso
          );
          const targetTokens =
            sessionTokens.length > 0
              ? sessionTokens
              : watch.push_token
                ? [watch.push_token]
                : [];

          // Skip silently when no device push token is registered so alert_events doesn't spam
          if (targetTokens.length === 0) {
            continue;
          }

          const undeliveredTokens = targetTokens.filter(
            (token) => deliveryByToken.get(token)?.status !== 'delivered'
          );

          if (undeliveredTokens.length === 0) {
            this.store.markWatchAlertDelivered(
              watch.id,
              nowIso,
              poolAddress,
              watch.baseline_at
            );
            continue;
          }

          // Respect failed-delivery retry backoff per undelivered recipient
          const dueTokens = undeliveredTokens.filter((token) => {
            const prior = deliveryByToken.get(token);
            const lastAttemptIso = prior?.last_attempt_at ?? watch.last_attempt_at;
            if (!lastAttemptIso) return true;
            // Allow test/manual reset via watch.last_attempt_at === null to unblock retries
            if (watch.last_attempt_at === null) return true;
            const sinceAttempt = now.getTime() - new Date(lastAttemptIso).getTime();
            return sinceAttempt >= FAILED_DELIVERY_RETRY_BACKOFF_MS;
          });

          if (dueTokens.length === 0) {
            continue;
          }

          const roundedDrop = Math.round(dropPct * 10) / 10;
          const poolLabel = info.name || poolRow.pool_name || watch.mint.slice(0, 6);
          const baselineLabel = baselineAt
            ? new Date(baselineAt).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
            : 'baseline';

          const sendResults = await Promise.all(
            dueTokens.map(async (token) => {
              const res = await this.push.sendAlert({
                pushToken: token,
                title: `ExitGuards Alert: ${poolLabel}`,
                body: `This pool's USD reserve fell ${roundedDrop}% since ${baselineLabel}.`,
                data: {
                  mint: watch.mint,
                  wallet: watch.wallet_pubkey,
                  poolAddress,
                  dropPct: String(roundedDrop),
                  url: `exitguards://holding/${watch.mint}?wallet=${watch.wallet_pubkey}`,
                },
              });
              return { token, res };
            })
          );

          let anySent = false;
          for (const { token, res } of sendResults) {
            this.store.upsertWatchEpisodeDelivery({
              watchId: watch.id,
              poolAddress,
              baselineAt: watch.baseline_at,
              pushToken: token,
              status: res.sent ? 'delivered' : 'failed',
              lastAttemptAt: nowIso,
            });
            if (res.sent) {
              anySent = true;
            }
          }

          const allSucceededThisBatch =
            dueTokens.length === undeliveredTokens.length &&
            sendResults.every((entry) => entry.res.sent);

          if (allSucceededThisBatch) {
            // Conditional on (poolAddress, watch.baseline_at) so an in-flight delivery for
            // an old pool can NEVER mark a newly repinned pool as already alerted.
            this.store.markWatchAlertDelivered(
              watch.id,
              nowIso,
              poolAddress,
              watch.baseline_at
            );
          } else {
            this.store.markWatchAlertAttemptFailed(
              watch.id,
              nowIso,
              poolAddress,
              watch.baseline_at
            );
          }

          if (anySent) {
            alertsTriggered += 1;
          }

          const firstSuccess = sendResults.find((r) => r.res.sent)?.res;
          const summaryResult = firstSuccess ?? sendResults[0].res;

          this.store.recordAlertEvent({
            walletPubkey: watch.wallet_pubkey,
            mint: watch.mint,
            poolAddress,
            dropPct: roundedDrop,
            baselineReserveUsd: baseline,
            currentReserveUsd: info.reserveInUsd,
            pushStatus: summaryResult.sent
              ? `sent:${summaryResult.provider}`
              : `failed:${summaryResult.reason ?? 'unknown'}`,
            createdAt: nowIso,
          });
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
