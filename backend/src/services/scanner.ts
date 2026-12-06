import { PublicKey } from '@solana/web3.js';
import type { AppConfig, OutputMintSymbol, OutputTokenSpec } from '../config';
import { resolveOutputToken } from '../config';
import type { ExitGuardStore } from '../db';
import type {
  HoldingQuoteStatus,
  PinnedPoolSummary,
  ScannedHolding,
  WalletScanResponse,
} from '../types';
import { CoinGeckoService, type CoinGeckoPoolInfo, type CoinGeckoTokenInfo } from './coingecko';
import { JupiterService } from './jupiter';
import { rawToUi, SolanaService, type SplHolding } from './solana';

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
  private readonly demoCache = new Map<
    string,
    { response: WalletScanResponse; expiresAt: number }
  >();

  constructor(
    private readonly config: AppConfig,
    private readonly store: ExitGuardStore,
    private readonly solana: SolanaService,
    private readonly coingecko: CoinGeckoService,
    private readonly jupiter: JupiterService
  ) {}

  async scanWallet(params: {
    walletPubkey: string;
    outputSymbol?: OutputMintSymbol;
    isDemo?: boolean;
  }): Promise<WalletScanResponse> {
    const pubkey = new PublicKey(params.walletPubkey).toBase58();
    const outputToken = resolveOutputToken(params.outputSymbol);
    const isDemo = Boolean(params.isDemo);

    if (isDemo) {
      const cached = this.demoCache.get(outputToken.symbol);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.response;
      }
    }

    const allHoldings = await this.solana.getSplHoldings(pubkey);
    const candidateHoldings = allHoldings.filter(
      (h) => h.mint !== outputToken.mint && h.rawBalance > 0n
    );

    const allMints = candidateHoldings.map((h) => h.mint);
    const tokenInfoMap = await this.safeGetTokensMulti([
      ...allMints,
      outputToken.mint,
    ]);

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

    const pinnedPools = await this.resolveAndPinPools(
      ranked.map((r) => ({ mint: r.holding.mint, tokenInfo: r.tokenInfo })),
      isDemo ? 'demo' : 'scan'
    );

    const watchesByMint = new Map(
      this.store.getWatchesForWallet(pubkey).map((w) => [w.mint, w])
    );

    const holdings = await mapWithConcurrency(ranked, 4, async (item) =>
      this.buildScannedHolding({
        holding: item.holding,
        tokenInfo: item.tokenInfo,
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
      totalSplHoldings: candidateHoldings.length,
      returnedCount: holdings.length,
      attribution: 'Data provided by CoinGecko',
      holdings,
    };

    if (isDemo) {
      this.demoCache.set(outputToken.symbol, {
        response,
        expiresAt: Date.now() + 20_000,
      });
    }

    return response;
  }

  async getSingleHolding(params: {
    mint: string;
    walletPubkey?: string;
    outputSymbol?: OutputMintSymbol;
  }): Promise<ScannedHolding> {
    const mint = new PublicKey(params.mint).toBase58();
    const outputToken = resolveOutputToken(params.outputSymbol);
    const walletPubkey = params.walletPubkey
      ? new PublicKey(params.walletPubkey).toBase58()
      : null;

    const [tokenInfoMap, allHoldings] = await Promise.all([
      this.safeGetTokensMulti([mint, outputToken.mint]),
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
      decimals: tokenInfo?.decimals ?? 6,
      spendableUi: 0,
      tokenProgram: 'spl',
      isFrozen: false,
    };

    const pinnedMap = await this.resolveAndPinPools(
      [{ mint, tokenInfo }],
      'scan'
    );
    const watchRow = walletPubkey
      ? this.store
          .getWatchesForWallet(walletPubkey)
          .find((w) => w.mint === mint) ?? null
      : null;

    return this.buildScannedHolding({
      holding: existingHolding,
      tokenInfo,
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
    const tokens = await this.safeGetTokensMulti([mint]);
    const pinned = await this.resolveAndPinPools(
      [{ mint, tokenInfo: tokens.get(mint) }],
      source
    );
    return pinned.get(mint) ?? null;
  }

  private async safeGetTokensMulti(
    mints: string[]
  ): Promise<Map<string, CoinGeckoTokenInfo>> {
    if (mints.length === 0) return new Map();
    try {
      return await this.coingecko.getTokensMulti(mints);
    } catch {
      return new Map();
    }
  }

  private async resolveAndPinPools(
    items: Array<{ mint: string; tokenInfo?: CoinGeckoTokenInfo }>,
    source: 'user' | 'demo' | 'scan'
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
      if (addr && info && info.reserveInUsd < 10 && !fallbackMints.includes(item.mint)) {
        fallbackMints.push(item.mint);
      }
    }

    await mapWithConcurrency(fallbackMints, 3, async (mint) => {
      try {
        const top = await this.coingecko.getTokenTopPool(mint);
        const currentAddr = candidatePoolAddresses.get(mint);
        const currentReserve = currentAddr
          ? (poolInfoByAddress.get(currentAddr)?.reserveInUsd ?? 0)
          : 0;
        if (top && top.reserveInUsd >= currentReserve) {
          candidatePoolAddresses.set(mint, top.address);
          poolInfoByAddress.set(top.address, top);
        }
      } catch {
        // Ignore single-pool lookup failure
      }
    });

    for (const item of items) {
      const existingPinned = this.store.getWatchedPoolByMint(item.mint);
      const resolvedPoolAddr = candidatePoolAddresses.get(item.mint);
      let poolInfo = resolvedPoolAddr
        ? poolInfoByAddress.get(resolvedPoolAddr)
        : undefined;

      // Avoid spurious baseline resets when an already-pinned pool is still active
      // and a competing pool is not meaningfully larger (>10% higher reserve).
      if (
        existingPinned &&
        poolInfo &&
        poolInfo.address !== existingPinned.pool_address &&
        existingPinned.last_reserve_usd >= 10 &&
        poolInfo.reserveInUsd <= existingPinned.last_reserve_usd * 1.1
      ) {
        const pinnedFresh = poolInfoByAddress.get(existingPinned.pool_address);
        if (pinnedFresh) {
          poolInfo = pinnedFresh;
        } else {
          poolInfo = {
            address: existingPinned.pool_address,
            name: existingPinned.pool_name,
            reserveInUsd: existingPinned.last_reserve_usd,
            poolCreatedAt: null,
            baseTokenAddress: null,
            quoteTokenAddress: null,
            baseTokenPriceUsd: null,
            quoteTokenPriceUsd: null,
          };
        }
      }

      if (poolInfo) {
        const { pool, resetBaseline } = this.store.upsertWatchedPool({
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

        result.set(item.mint, {
          poolAddress: pool.pool_address,
          poolName: pool.pool_name,
          poolCreatedAt: poolInfo.poolCreatedAt,
          baselineReserveUsd: pool.baseline_reserve_usd,
          baselineAt: pool.baseline_at,
          currentReserveUsd: pool.last_reserve_usd,
          lastCheckedAt: pool.last_checked_at,
          reserveChangePct: computeReserveChangePct(
            pool.baseline_reserve_usd,
            pool.last_reserve_usd
          ),
          baselineResetReason: resetBaseline
            ? 'Top liquidity pool changed; baseline reset to new pinned pool'
            : undefined,
        });
      } else {
        const stored = this.store.getWatchedPoolByMint(item.mint);
        if (stored) {
          result.set(item.mint, {
            poolAddress: stored.pool_address,
            poolName: stored.pool_name,
            poolCreatedAt: null,
            baselineReserveUsd: stored.baseline_reserve_usd,
            baselineAt: stored.baseline_at,
            currentReserveUsd: stored.last_reserve_usd,
            lastCheckedAt: stored.last_checked_at,
            reserveChangePct: computeReserveChangePct(
              stored.baseline_reserve_usd,
              stored.last_reserve_usd
            ),
          });
        }
      }
    }

    return result;
  }

  private async buildScannedHolding(params: {
    holding: SplHolding;
    tokenInfo?: CoinGeckoTokenInfo;
    outputToken: OutputTokenSpec;
    outputPriceUsd: number | null;
    pinnedPool: PinnedPoolSummary | null;
    watchRow: {
      threshold_pct: number;
      last_alerted_at: string | null;
    } | null;
  }): Promise<ScannedHolding> {
    const { holding, tokenInfo, outputToken, outputPriceUsd, pinnedPool, watchRow } =
      params;

    const decimals = holding.decimals || tokenInfo?.decimals || 6;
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
      symbol: tokenInfo?.symbol || `${holding.mint.slice(0, 4)}...${holding.mint.slice(-4)}`,
      name: tokenInfo?.name || 'Unknown SPL Token',
      decimals,
      imageUrl: tokenInfo?.imageUrl ?? null,
      tokenProgram: holding.tokenProgram,
      rawBalance: holding.rawBalance.toString(),
      spendableRaw: holding.spendableRaw.toString(),
      spendableUi: holding.spendableUi,
      isFrozen: holding.isFrozen,
      referencePriceUsd,
      referenceValueUsd,
      outputMint: outputToken.mint,
      outputSymbol: outputToken.symbol,
      executableOutRaw: null,
      executableOutUi: null,
      executableValueUsd: null,
      minOutRaw: null,
      minOutUi: null,
      exitGapPct: null,
      priceImpactPct: null,
      routeLabels: [],
      quoteExpiresAt: null,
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

    if (holding.spendableRaw <= 0n) {
      base.status = referencePriceUsd === null ? 'missing_reference_price' : 'no_route';
      base.statusReason =
        holding.rawBalance === 0n
          ? 'Connected wallet holds 0 of this token'
          : 'No spendable balance';
      return base;
    }

    if (holding.mint === outputToken.mint) {
      base.status = 'executable';
      base.executableOutRaw = holding.spendableRaw.toString();
      base.executableOutUi = holding.spendableUi;
      base.executableValueUsd = referenceValueUsd;
      base.minOutRaw = holding.spendableRaw.toString();
      base.minOutUi = holding.spendableUi;
      base.exitGapPct = 0;
      return base;
    }

    const quote = await this.jupiter.getQuote({
      inputMint: holding.mint,
      outputMint: outputToken.mint,
      amountRaw: holding.spendableRaw.toString(),
      slippageBps: 150,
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
      base.quoteExpiresAt = new Date(
        Date.now() + this.config.quoteTtlMs
      ).toISOString();

      if (referencePriceUsd === null || referenceValueUsd === null) {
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

    // quote.status === 'no_route'
    if (referencePriceUsd === null) {
      base.status = 'missing_reference_price';
      base.statusReason = 'No CoinGecko reference price and no Jupiter route';
    } else {
      base.status = 'no_route';
      base.statusReason = quote.reason;
    }
    return base;
  }
}
