export class ProviderUnavailableError extends Error {
  constructor(
    public readonly provider: 'coingecko' | 'jupiter' | 'solana',
    message: string,
    public readonly statusCode?: number
  ) {
    super(message);
    this.name = 'ProviderUnavailableError';
  }
}

export interface CoinGeckoTokenInfo {
  address: string;
  name: string | null;
  symbol: string | null;
  decimals: number | null;
  imageUrl: string | null;
  priceUsd: number | null;
  totalReserveInUsd: number | null;
  topPoolAddresses: string[];
}

export interface CoinGeckoPoolInfo {
  address: string;
  name: string | null;
  reserveInUsd: number | null;
  poolCreatedAt: string | null;
  baseTokenAddress: string | null;
  quoteTokenAddress: string | null;
  baseTokenPriceUsd: number | null;
  quoteTokenPriceUsd: number | null;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const MAX_CACHE_ENTRIES = 1000;

function setBoundedCache<T>(
  cache: Map<string, CacheEntry<T>>,
  key: string,
  entry: CacheEntry<T>
): void {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(key, entry);
}

function parseNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function stripSolanaPrefix(id?: string | null): string | null {
  if (!id) return null;
  return id.startsWith('solana_') ? id.slice('solana_'.length) : id;
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export class CoinGeckoService {
  private readonly tokenCache = new Map<string, CacheEntry<CoinGeckoTokenInfo>>();
  private readonly topPoolCache = new Map<string, CacheEntry<CoinGeckoPoolInfo | null>>();

  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly fetchImpl: typeof fetch = fetch
  ) {}

  private async requestJson<T>(path: string): Promise<T> {
    if (!this.apiKey) {
      throw new ProviderUnavailableError('coingecko', 'COINGECKO_API_KEY is not configured');
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);

    try {
      const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        headers: {
          'x-cg-pro-api-key': this.apiKey,
          accept: 'application/json',
        },
        signal: controller.signal,
      });

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new ProviderUnavailableError(
          'coingecko',
          `CoinGecko HTTP ${res.status}: ${text.slice(0, 160)}`,
          res.status
        );
      }

      return (await res.json()) as T;
    } catch (err) {
      if (err instanceof ProviderUnavailableError) throw err;
      throw new ProviderUnavailableError(
        'coingecko',
        err instanceof Error ? err.message : 'CoinGecko request failed'
      );
    } finally {
      clearTimeout(timeout);
    }
  }

  async getTokensMulti(mints: string[]): Promise<Map<string, CoinGeckoTokenInfo>> {
    const result = new Map<string, CoinGeckoTokenInfo>();
    const unique = Array.from(new Set(mints.filter(Boolean)));
    const now = Date.now();
    const missing: string[] = [];

    for (const mint of unique) {
      const cached = this.tokenCache.get(mint);
      if (cached && cached.expiresAt > now) {
        result.set(mint, cached.value);
      } else {
        missing.push(mint);
      }
    }

    let failedBatches = 0;
    let firstError: unknown = null;
    const batches = chunkArray(missing, 30);

    for (const batch of batches) {
      try {
        const joined = batch.map(encodeURIComponent).join(',');
        const payload = await this.requestJson<{ data?: Array<Record<string, unknown>> }>(
          `/onchain/networks/solana/tokens/multi/${joined}`
        );

        for (const item of payload.data ?? []) {
          const attrs = (item.attributes ?? {}) as Record<string, unknown>;
          const rels = (item.relationships ?? {}) as Record<string, unknown>;
          const topPoolsRel =
            (rels.top_pools as { data?: Array<{ id?: string }> } | undefined)?.data ?? [];
          const address = String(attrs.address || stripSolanaPrefix(String(item.id || '')) || '');
          if (!address) continue;

          const info: CoinGeckoTokenInfo = {
            address,
            name: typeof attrs.name === 'string' ? attrs.name : null,
            symbol: typeof attrs.symbol === 'string' ? attrs.symbol : null,
            decimals: parseNullableNumber(attrs.decimals),
            imageUrl: typeof attrs.image_url === 'string' ? attrs.image_url : null,
            priceUsd: parseNullableNumber(attrs.price_usd),
            totalReserveInUsd: parseNullableNumber(attrs.total_reserve_in_usd),
            topPoolAddresses: topPoolsRel
              .map((p) => stripSolanaPrefix(p.id))
              .filter((p): p is string => Boolean(p)),
          };

          setBoundedCache(this.tokenCache, address, {
            value: info,
            expiresAt: now + 30_000,
          });
          result.set(address, info);
        }
      } catch (err) {
        failedBatches += 1;
        if (!firstError) firstError = err;
      }
    }

    if (batches.length > 0 && failedBatches === batches.length && result.size === 0) {
      throw firstError;
    }

    return result;
  }

  async getTokenTopPool(mint: string): Promise<CoinGeckoPoolInfo | null> {
    const now = Date.now();
    const cached = this.topPoolCache.get(mint);
    if (cached && cached.expiresAt > now) {
      return cached.value;
    }

    const payload = await this.requestJson<{ data?: Array<Record<string, unknown>> }>(
      `/onchain/networks/solana/tokens/${encodeURIComponent(mint)}/pools?page=1`
    );

    const parsed = (payload.data ?? [])
      .map((item) => this.parsePoolRecord(item))
      .filter(
        (pool): pool is CoinGeckoPoolInfo =>
          pool !== null && pool.reserveInUsd !== null
      )
      .sort((a, b) => (b.reserveInUsd ?? -1) - (a.reserveInUsd ?? -1));

    const top = parsed[0] ?? null;
    setBoundedCache(this.topPoolCache, mint, {
      value: top,
      expiresAt: now + 120_000,
    });
    return top;
  }

  /**
   * Fetches up to 50 pools per CoinGecko /pools/multi call to conserve quota.
   */
  async getPoolsMulti(poolAddresses: string[]): Promise<Map<string, CoinGeckoPoolInfo>> {
    const result = new Map<string, CoinGeckoPoolInfo>();
    const unique = Array.from(new Set(poolAddresses.filter(Boolean)));
    if (unique.length === 0) return result;

    let failedBatches = 0;
    let firstError: unknown = null;
    const batches = chunkArray(unique, 50);

    for (const batch of batches) {
      try {
        const joined = batch.map(encodeURIComponent).join(',');
        const payload = await this.requestJson<{ data?: Array<Record<string, unknown>> }>(
          `/onchain/networks/solana/pools/multi/${joined}`
        );

        for (const item of payload.data ?? []) {
          const parsed = this.parsePoolRecord(item);
          if (parsed) {
            result.set(parsed.address, parsed);
          }
        }
      } catch (err) {
        failedBatches += 1;
        if (!firstError) firstError = err;
      }
    }

    if (batches.length > 0 && failedBatches === batches.length && result.size === 0) {
      throw firstError;
    }

    return result;
  }

  private parsePoolRecord(item: Record<string, unknown>): CoinGeckoPoolInfo | null {
    const attrs = (item.attributes ?? {}) as Record<string, unknown>;
    const rels = (item.relationships ?? {}) as Record<string, unknown>;
    const address = String(attrs.address || stripSolanaPrefix(String(item.id || '')) || '');
    if (!address) return null;

    const baseId = (rels.base_token as { data?: { id?: string } } | undefined)?.data?.id;
    const quoteId = (rels.quote_token as { data?: { id?: string } } | undefined)?.data?.id;

    return {
      address,
      name: typeof attrs.name === 'string' ? attrs.name : null,
      // Preserve null so missing provider data is never mistaken for a $0 reserve drop.
      reserveInUsd: parseNullableNumber(attrs.reserve_in_usd),
      poolCreatedAt:
        typeof attrs.pool_created_at === 'string' ? attrs.pool_created_at : null,
      baseTokenAddress: stripSolanaPrefix(baseId),
      quoteTokenAddress: stripSolanaPrefix(quoteId),
      baseTokenPriceUsd: parseNullableNumber(attrs.base_token_price_usd),
      quoteTokenPriceUsd: parseNullableNumber(attrs.quote_token_price_usd),
    };
  }
}
