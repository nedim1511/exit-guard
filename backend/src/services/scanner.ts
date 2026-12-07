import { PublicKey } from '@solana/web3.js';
import type { AppConfig, OutputMintSymbol, OutputTokenSpec } from '../config';
import { resolveOutputToken } from '../config';
import type { DeviceWatchRow, ExitGuardsStore } from '../db';
import type {
  PinnedPoolSummary,
  ScannedHolding,
  WalletScanResponse,
} from '../types';
import {
  CoinGeckoService,
  type CoinGeckoPoolInfo,
  type CoinGeckoTokenInfo,
} from './coingecko';
import { JupiterService } from './jupiter';
import { rawToUi, SolanaService, type SplHolding } from './solana';

const MAX_CANDIDATE_MINTS_PER_SCAN = 150;
const SCAN_CACHE_TTL_MS = 25_000;
const MAX_SCAN_CACHE_ENTRIES = 100;

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function next(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const runners = Array.from({ length: Math.min(limit, items.length) }, () =>
    next()
  );
  await Promise.all(runners);
  return results;
}

function computeReserveChangePct(
  baselineReserveUsd: number | null,
  currentReserveUsd: number | null
): number | null {
  if (
    baselineReserveUsd === null ||
    currentReserveUsd === null ||
    baselineReserveUsd <= 0
  ) {
    return null;
  }
  return ((currentReserveUsd - baselineReserveUsd) / baselineReserveUsd) * 100;
}

export class ScannerService {
  private readonly scanCache = new Map<
    string,
    { response: WalletScanResponse; expiresAt: number }
  >();

  constructor(
    private readonly config: AppConfig,
    private readonly store: ExitGuardsStore,
    private readonly solana: SolanaService,
    private readonly coingecko: CoinGeckoService,
    private readonly jupiter: JupiterService
  ) {}

  private overlayWatchState(
    response: WalletScanResponse,
    walletPubkey: string,
    includeWatchState: boolean
  ): WalletScanResponse {
    const watchesByMint = includeWatchState
      ? new Map(this.store.getWatchesForWallet(walletPubkey).map((w) => [w.mint, w]))
      : new Map<string, DeviceWatchRow>();
    const now = Date.now();
    return {
      ...response,
      holdings: response.holdings.map((h) => {
        const watchRow = watchesByMint.get(h.mint) ?? null;
        const remainingTtl =
          h.quoteExpiresAt !== null
            ? Math.max(0, new Date(h.quoteExpiresAt).getTime() - now)
            : null;
        return {
          ...h,
          quoteTtlMs: remainingTtl,
          watch: {
            isWatched: Boolean(watchRow),
            thresholdPct: watchRow?.threshold_pct ?? this.config.watchThresholdPct,
            lastAlertedAt: watchRow?.last_alerted_at ?? null,
          },
        };
      }),
    };
  }

  async scanWallet(params: {
    walletPubkey: string;
    outputSymbol?: OutputMintSymbol;
    isDemo?: boolean;
    includeWatchState?: boolean;
  }): Promise<WalletScanResponse> {
    const pubkey = new PublicKey(params.walletPubkey).toBase58();
    const outputToken = resolveOutputToken(params.outputSymbol);
    const isDemo = Boolean(params.isDemo);
    const includeWatchState = Boolean(params.includeWatchState);
    const cacheKey = `${isDemo ? 'demo' : pubkey}:${outputToken.symbol}`;

    const cached = this.scanCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return this.overlayWatchState(cached.response, pubkey, includeWatchState);
    }

    const allHoldings = await this.solana.getSplHoldings(pubkey);
    const alreadyInOutputCount = allHoldings.filter(
      (h) => h.mint === outputToken.mint && h.rawBalance > 0n
    ).length;
    const candidateHoldings = allHoldings
      .filter((h) => h.mint !== outputToken.mint && h.rawBalance > 0n)
      // Prioritize spendable ATA holdings over frozen/non-ATA dust before applying safety cap
      .sort((a, b) => {
        const aSpendable = a.spendableRaw > 0n ? 1 : 0;
        const bSpendable = b.spendableRaw > 0n ? 1 : 0;
        if (aSpendable !== bSpendable) return bSpendable - aSpendable;
        return b.spendableUi - a.spendableUi;
      })
      .slice(0, MAX_CANDIDATE_MINTS_PER_SCAN);

    const allMints = candidateHoldings.map((h) => h.mint);
    const { map: tokenInfoMap, providerUnavailable: cgUnavailable } =
      await this.fetchTokensMultiWithStatus([...allMints, outputToken.mint]);

    const outputInfo = tokenInfoMap.get(outputToken.mint);
    const outputPriceUsd =
      outputInfo?.priceUsd ?? (outputToken.symbol === 'USDC' ? 1.0 : null);

    const ranked = candidateHoldings
      .map((holding) => {
        const tokenInfo = tokenInfoMap.get(holding.mint);
        const priceUsd = tokenInfo?.priceUsd ?? null;
        const referenceValueUsd =
          priceUsd !== null ? holding.spendableUi * priceUsd : null;
        return { holding, tokenInfo, priceUsd, referenceValueUsd };
      })
      .sort((a, b) => {
        if (a.referenceValueUsd !== null && b.referenceValueUsd !== null) {
          return b.referenceValueUsd - a.referenceValueUsd;
        }
        if (a.referenceValueUsd !== null) return -1;
        if (b.referenceValueUsd !== null) return 1;
        return b.holding.spendableUi - a.holding.spendableUi;
      })
      .slice(0, this.config.topHoldingsLimit);

    const watchesByMint = includeWatchState
      ? new Map(this.store.getWatchesForWallet(pubkey).map((w) => [w.mint, w]))
      : new Map<string, DeviceWatchRow>();

    const pinnedPools = await this.resolveAndPinPools(
      ranked.map((r) => ({ mint: r.holding.mint, tokenInfo: r.tokenInfo })),
      isDemo ? 'demo' : 'scan',
      watchesByMint
    );

    const holdings = await mapWithConcurrency(ranked, 4, async (item) =>
      this.buildScannedHolding({
        holding: item.holding,
        tokenInfo: item.tokenInfo,
        coingeckoUnavailable: cgUnavailable,
        outputToken,
        outputPriceUsd,
        pinnedPool: pinnedPools.get(item.holding.mint) ?? null,
        watchRow: watchesByMint.get(item.holding.mint) ?? null,
      })
    );

    const response: WalletScanResponse = {
      walletPubkey: pubkey,
      isDemo,
      outputMint: outputToken.mint,
      outputSymbol: outputToken.symbol,
      outputPriceUsd,
      scannedAt: new Date().toISOString(),
      totalSplHoldings: allHoldings.filter(
        (h) => h.mint !== outputToken.mint && h.rawBalance > 0n
      ).length,
      alreadyInOutputCount,
      returnedCount: holdings.length,
      attribution: 'Data provided by CoinGecko',
      holdings,
    };

    if (this.scanCache.size >= MAX_SCAN_CACHE_ENTRIES) {
      const oldest = this.scanCache.keys().next().value;
      if (oldest !== undefined) this.scanCache.delete(oldest);
    }
    this.scanCache.set(cacheKey, {
      response,
      expiresAt: Date.now() + SCAN_CACHE_TTL_MS,
    });

    return response;
  }

  async getSingleHolding(params: {
    mint: string;
    walletPubkey?: string;
    outputSymbol?: OutputMintSymbol;
    includeWatchState?: boolean;
  }): Promise<ScannedHolding> {
    const mint = new PublicKey(params.mint).toBase58();
    const outputToken = resolveOutputToken(params.outputSymbol);
    const walletPubkey = params.walletPubkey
      ? new PublicKey(params.walletPubkey).toBase58()
      : null;
    const includeWatchState = Boolean(params.includeWatchState);

    const [{ map: tokenInfoMap, providerUnavailable: cgUnavailable }, allHoldings] =
      await Promise.all([
        this.fetchTokensMultiWithStatus([mint, outputToken.mint]),
        walletPubkey ? this.solana.getSplHoldings(walletPubkey) : Promise.resolve([]),
      ]);

    const tokenInfo = tokenInfoMap.get(mint);
    const outputInfo = tokenInfoMap.get(outputToken.mint);
    const outputPriceUsd =
      outputInfo?.priceUsd ?? (outputToken.symbol === 'USDC' ? 1.0 : null);

    const existingHolding: SplHolding = allHoldings.find((h) => h.mint === mint) ?? {
      mint,
      rawBalance: 0n,
      spendableRaw: 0n,
      sourceAccount: null,
      accountCount: 0,
      decimals: tokenInfo?.decimals ?? 6,
      spendableUi: 0,
      tokenProgram: 'spl',
      isFrozen: false,
      hasNonAtaBalance: false,
    };

    const watchRow =
      walletPubkey && includeWatchState
        ? this.store
            .getWatchesForWallet(walletPubkey)
            .find((w) => w.mint === mint) ?? null
        : null;

    const watchesByMint = new Map<string, DeviceWatchRow>();
    if (watchRow) watchesByMint.set(mint, watchRow);

    const pinnedMap = await this.resolveAndPinPools(
      [{ mint, tokenInfo }],
      'scan',
      watchesByMint
    );

    return this.buildScannedHolding({
      holding: existingHolding,
      tokenInfo,
      coingeckoUnavailable: cgUnavailable,
      outputToken,
      outputPriceUsd,
      pinnedPool: pinnedMap.get(mint) ?? null,
      watchRow,
    });
  }

  async pinTopPoolForMint(
    mint: string,
    source: 'user' | 'demo' | 'scan'
  ): Promise<PinnedPoolSummary | null> {
    const { map: tokens } = await this.fetchTokensMultiWithStatus([mint]);
    const pinned = await this.resolveAndPinPools(
      [{ mint, tokenInfo: tokens.get(mint) }],
      source,
      new Map()
    );
    return pinned.get(mint) ?? null;
  }

  private async fetchTokensMultiWithStatus(
    mints: string[]
  ): Promise<{ map: Map<string, CoinGeckoTokenInfo>; providerUnavailable: boolean }> {
    if (mints.length === 0) {
      return { map: new Map(), providerUnavailable: false };
    }
    try {
      const map = await this.coingecko.getTokensMulti(mints);
      return { map, providerUnavailable: false };
    } catch {
      return { map: new Map(), providerUnavailable: true };
    }
  }

  private async resolveAndPinPools(
    items: Array<{ mint: string; tokenInfo?: CoinGeckoTokenInfo }>,
    source: 'user' | 'demo' | 'scan',
    watchesByMint: Map<string, DeviceWatchRow>
  ): Promise<Map<string, PinnedPoolSummary>> {
    const result = new Map<string, PinnedPoolSummary>();
    const nowIso = new Date().toISOString();

    const candidatePoolAddresses = new Map<string, string>();
    const fallbackMints: string[] = [];

    for (const item of items) {
      const topPool = item.tokenInfo?.topPoolAddresses?.[0];
      if (topPool) {
        candidatePoolAddresses.set(item.mint, topPool);
      } else {
        fallbackMints.push(item.mint);
      }
    }

    const poolInfoByAddress = new Map<string, CoinGeckoPoolInfo>();
    if (candidatePoolAddresses.size > 0) {
      try {
        const batch = await this.coingecko.getPoolsMulti(
          Array.from(candidatePoolAddresses.values())
        );
        for (const [addr, info] of batch) {
          poolInfoByAddress.set(addr, info);
        }
      } catch {
        // Provider errors are tolerated; existing SQLite pool info remains usable
      }
    }

    for (const item of items) {
      const addr = candidatePoolAddresses.get(item.mint);
      const info = addr ? poolInfoByAddress.get(addr) : undefined;
      if (
        addr &&
        (!info || info.reserveInUsd === null || info.reserveInUsd < 10) &&
        !fallbackMints.includes(item.mint)
      ) {
        fallbackMints.push(item.mint);
      }
    }

    await mapWithConcurrency(fallbackMints, 3, async (mint) => {
      try {
        const top = await this.coingecko.getTokenTopPool(mint);
        const currentAddr = candidatePoolAddresses.get(mint);
        const currentReserve = currentAddr
          ? (poolInfoByAddress.get(currentAddr)?.reserveInUsd ?? -1)
          : -1;
        if (top && top.reserveInUsd !== null && top.reserveInUsd >= currentReserve) {
          candidatePoolAddresses.set(mint, top.address);
          poolInfoByAddress.set(top.address, top);
        }
      } catch {
        // Ignore single-pool lookup failure
      }
    });

    for (const item of items) {
      const existingPinned = this.store.getPinnedPoolByMint(item.mint);
      const resolvedPoolAddr = candidatePoolAddresses.get(item.mint);
      let poolInfo = resolvedPoolAddr
        ? poolInfoByAddress.get(resolvedPoolAddr)
        : undefined;

      // Never pin a pool whose reserve is null/missing from provider
      if (poolInfo && poolInfo.reserveInUsd === null) {
        poolInfo = undefined;
      }

      // Never allow an unauthenticated scan/demo request to repin a mint that has active
      // user watches — only an explicit 'user' watch registration may switch a watched mint's pool.
      const keepExistingDueToWatch =
        existingPinned &&
        poolInfo &&
        poolInfo.address !== existingPinned.pool_address &&
        source !== 'user' &&
        this.store.hasWatchesForMint(item.mint);

      // Avoid spurious baseline resets when an already-pinned pool is still active
      // and a competing pool is not meaningfully larger (>10% higher reserve).
      const keepExistingDueToThreshold =
        existingPinned &&
        poolInfo &&
        poolInfo.reserveInUsd !== null &&
        poolInfo.address !== existingPinned.pool_address &&
        existingPinned.last_reserve_usd >= 10 &&
        poolInfo.reserveInUsd <= existingPinned.last_reserve_usd * 1.1;

      if (keepExistingDueToWatch || keepExistingDueToThreshold) {
        const pinnedFresh = poolInfoByAddress.get(existingPinned.pool_address);
        if (pinnedFresh && pinnedFresh.reserveInUsd !== null) {
          poolInfo = pinnedFresh;
        } else {
          // Do NOT stamp a stale cached reserve with a fresh last_checked_at;
          // fall through to the existingPinned branch to preserve its real timestamp.
          poolInfo = undefined;
        }
      }

      const watch = watchesByMint.get(item.mint);

      if (poolInfo && poolInfo.reserveInUsd !== null) {
        const { pool, resetBaseline } = this.store.pinMintPool({
          poolAddress: poolInfo.address,
          mint: item.mint,
          poolName: poolInfo.name,
          reserveUsd: poolInfo.reserveInUsd,
          nowIso,
          source,
        });

        const snapshots = this.store.getSnapshots(pool.pool_address, 1);
        if (snapshots.length === 0) {
          this.store.recordSnapshot({
            poolAddress: pool.pool_address,
            reserveUsd: poolInfo.reserveInUsd,
            priceUsd: item.tokenInfo?.priceUsd ?? null,
            capturedAt: nowIso,
          });
        }

        // On repin, match the exact newly adopted reserve & timestamp written to device_watches
        const effectiveBaselineUsd = resetBaseline
          ? poolInfo.reserveInUsd
          : watch && watch.baseline_reserve_usd > 0
            ? watch.baseline_reserve_usd
            : pool.baseline_reserve_usd;
        const effectiveBaselineAt = resetBaseline
          ? nowIso
          : watch && watch.baseline_at
            ? watch.baseline_at
            : pool.baseline_at;

        result.set(item.mint, {
          poolAddress: pool.pool_address,
          poolName: pool.pool_name,
          poolCreatedAt: poolInfo.poolCreatedAt,
          baselineReserveUsd: effectiveBaselineUsd,
          baselineAt: effectiveBaselineAt,
          currentReserveUsd: pool.last_reserve_usd,
          lastCheckedAt: pool.last_checked_at,
          reserveChangePct: computeReserveChangePct(
            effectiveBaselineUsd,
            pool.last_reserve_usd
          ),
          baselineResetReason: resetBaseline
            ? 'Top liquidity pool changed; baseline reset to new pinned pool'
            : undefined,
        });
      } else if (existingPinned) {
        const effectiveBaselineUsd =
          watch && watch.baseline_reserve_usd > 0
            ? watch.baseline_reserve_usd
            : existingPinned.baseline_reserve_usd;
        const effectiveBaselineAt =
          watch && watch.baseline_at ? watch.baseline_at : existingPinned.baseline_at;

        result.set(item.mint, {
          poolAddress: existingPinned.pool_address,
          poolName: existingPinned.pool_name,
          poolCreatedAt: null,
          baselineReserveUsd: effectiveBaselineUsd,
          baselineAt: effectiveBaselineAt,
          currentReserveUsd: existingPinned.last_reserve_usd,
          lastCheckedAt: existingPinned.last_checked_at,
          reserveChangePct: computeReserveChangePct(
            effectiveBaselineUsd,
            existingPinned.last_reserve_usd
          ),
        });
      }
    }

    return result;
  }

  private async buildScannedHolding(params: {
    holding: SplHolding;
    tokenInfo?: CoinGeckoTokenInfo;
    coingeckoUnavailable: boolean;
    outputToken: OutputTokenSpec;
    outputPriceUsd: number | null;
    pinnedPool: PinnedPoolSummary | null;
    watchRow: DeviceWatchRow | null;
  }): Promise<ScannedHolding> {
    const {
      holding,
      tokenInfo,
      coingeckoUnavailable,
      outputToken,
      outputPriceUsd,
      pinnedPool,
      watchRow,
    } = params;

    const decimals = holding.decimals ?? tokenInfo?.decimals ?? 6;
    const referencePriceUsd = tokenInfo?.priceUsd ?? null;
    const referenceValueUsd =
      referencePriceUsd !== null ? holding.spendableUi * referencePriceUsd : null;

    const reserveHistory = pinnedPool
      ? this.store
          .getSnapshots(pinnedPool.poolAddress, 24)
          .reverse()
          .map((s) => ({
            reserveUsd: s.reserve_usd,
            priceUsd: s.price_usd,
            capturedAt: s.captured_at,
          }))
      : [];

    const base: ScannedHolding = {
      mint: holding.mint,
      symbol:
        tokenInfo?.symbol ||
        `${holding.mint.slice(0, 4)}...${holding.mint.slice(-4)}`,
      name: tokenInfo?.name || 'Unknown SPL Token',
      decimals,
      imageUrl: tokenInfo?.imageUrl ?? null,
      tokenProgram: holding.tokenProgram,
      rawBalance: holding.rawBalance.toString(),
      spendableRaw: holding.spendableRaw.toString(),
      spendableUi: holding.spendableUi,
      isFrozen: holding.isFrozen,
      hasNonAtaBalance: Boolean(holding.hasNonAtaBalance),
      referencePriceUsd,
      referenceValueUsd,
      outputMint: outputToken.mint,
      outputSymbol: outputToken.symbol,
      outputPriceUsd,
      executableOutRaw: null,
      executableOutUi: null,
      executableValueUsd: null,
      minOutRaw: null,
      minOutUi: null,
      exitGapPct: null,
      priceImpactPct: null,
      routeLabels: [],
      quoteExpiresAt: null,
      quoteTtlMs: null,
      status: 'no_route',
      statusReason: null,
      pinnedPool,
      watch: {
        isWatched: Boolean(watchRow),
        thresholdPct: watchRow?.threshold_pct ?? this.config.watchThresholdPct,
        lastAlertedAt: watchRow?.last_alerted_at ?? null,
      },
      reserveHistory,
    };

    if (holding.isFrozen) {
      base.status = 'frozen';
      base.statusReason = 'Token account is frozen; spendable balance is 0';
      return base;
    }

    if (holding.mint === outputToken.mint) {
      base.status = 'already_in_output';
      base.statusReason = `Already held in ${outputToken.symbol}; switch output token to exit`;
      return base;
    }

    if (holding.spendableRaw <= 0n) {
      if (holding.hasNonAtaBalance) {
        base.status = 'no_balance';
        base.statusReason =
          'Tokens are in a non-standard token account; move to your primary account to exit';
        return base;
      }
      base.status = coingeckoUnavailable ? 'provider_unavailable' : 'no_balance';
      base.statusReason = coingeckoUnavailable
        ? 'CoinGecko market data temporarily unavailable'
        : 'Connected wallet holds 0 spendable balance for this token';
      return base;
    }

    const quote = await this.jupiter.getQuote({
      inputMint: holding.mint,
      outputMint: outputToken.mint,
      amountRaw: holding.spendableRaw.toString(),
      slippageBps: 150,
      priority: 'scan',
    });

    if (quote.status === 'provider_unavailable') {
      base.status = 'provider_unavailable';
      base.statusReason = quote.reason;
      return base;
    }

    if (quote.status === 'ok') {
      const executableOutUi = rawToUi(quote.outAmountRaw, outputToken.decimals);
      const minOutUi = rawToUi(quote.minOutRaw, outputToken.decimals);
      const executableValueUsd =
        outputPriceUsd !== null ? executableOutUi * outputPriceUsd : null;

      base.executableOutRaw = quote.outAmountRaw;
      base.executableOutUi = executableOutUi;
      base.executableValueUsd = executableValueUsd;
      base.minOutRaw = quote.minOutRaw;
      base.minOutUi = minOutUi;
      base.priceImpactPct = quote.priceImpactPct;
      base.routeLabels = quote.routeLabels;
      const fetchedAt = quote.fetchedAt ?? Date.now();
      const expiresAtMs = fetchedAt + this.config.quoteTtlMs;
      base.quoteExpiresAt = new Date(expiresAtMs).toISOString();
      base.quoteTtlMs = Math.max(0, expiresAtMs - Date.now());

      if (coingeckoUnavailable && referencePriceUsd === null) {
        base.status = 'provider_unavailable';
        base.statusReason = 'CoinGecko market data temporarily unavailable';
      } else if (referencePriceUsd === null || referenceValueUsd === null) {
        base.status = 'missing_reference_price';
        base.statusReason = 'CoinGecko spot reference price unavailable';
      } else {
        base.status = 'executable';
        base.exitGapPct =
          referenceValueUsd > 0 && executableValueUsd !== null
            ? ((referenceValueUsd - executableValueUsd) / referenceValueUsd) * 100
            : null;
      }
      return base;
    }

    if (coingeckoUnavailable) {
      base.status = 'provider_unavailable';
      base.statusReason = 'CoinGecko market data temporarily unavailable';
    } else if (referencePriceUsd === null) {
      base.status = 'missing_reference_price';
      base.statusReason = 'No CoinGecko reference price and no Jupiter route';
    } else {
      base.status = 'no_route';
      base.statusReason = quote.reason;
    }
    return base;
  }
}
