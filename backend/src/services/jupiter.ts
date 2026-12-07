export interface JupiterQuoteResponse {
  inputMint: string;
  inAmount: string;
  outputMint: string;
  outAmount: string;
  otherAmountThreshold: string;
  swapMode: string;
  slippageBps: number;
  priceImpactPct?: string;
  routePlan?: Array<{
    swapInfo?: {
      label?: string;
    };
  }>;
  [key: string]: unknown;
}

export type QuoteResult =
  | {
      status: 'ok';
      quoteResponse: JupiterQuoteResponse;
      inAmountRaw: string;
      outAmountRaw: string;
      minOutRaw: string;
      priceImpactPct: number | null;
      routeLabels: string[];
      fetchedAt?: number;
    }
  | {
      status: 'no_route';
      reason: string;
    }
  | {
      status: 'provider_unavailable';
      reason: string;
    };

const MAX_QUOTE_CACHE_ENTRIES = 500;
const QUOTE_CACHE_TTL_MS = 40_000;
const STALE_FALLBACK_TTL_MS = 120_000;
const BUDGET_WINDOW_MS = 60_000;
const MAX_TOTAL_REQ_PER_MIN = 55;
const MAX_SCAN_REQ_PER_MIN = 45; // Always reserve >= 10 req/min for swap builds

export const MAX_PRIORITY_FEE_LAMPORTS = 1_000_000; // 0.001 SOL cap

export class JupiterService {
  private readonly quoteCache = new Map<
    string,
    { result: QuoteResult; fetchedAt: number; expiresAt: number }
  >();
  private readonly requestTimestamps: number[] = [];

  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly fetchImpl: typeof fetch = fetch
  ) {}

  private buildHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      accept: 'application/json',
      'content-type': 'application/json',
    };
    if (this.apiKey) {
      headers['x-api-key'] = this.apiKey;
    }
    return headers;
  }

  private consumeBudget(priority: 'scan' | 'swap'): boolean {
    const now = Date.now();
    while (
      this.requestTimestamps.length > 0 &&
      now - this.requestTimestamps[0] >= BUDGET_WINDOW_MS
    ) {
      this.requestTimestamps.shift();
    }
    const limit = priority === 'swap' ? MAX_TOTAL_REQ_PER_MIN : MAX_SCAN_REQ_PER_MIN;
    if (this.requestTimestamps.length >= limit) {
      return false;
    }
    this.requestTimestamps.push(now);
    return true;
  }

  async getQuote(params: {
    inputMint: string;
    outputMint: string;
    amountRaw: string;
    slippageBps?: number;
    fresh?: boolean;
    priority?: 'scan' | 'swap';
  }): Promise<QuoteResult> {
    const slippageBps = params.slippageBps ?? 150;
    const priority = params.priority ?? (params.fresh ? 'swap' : 'scan');
    const cacheKey = `${params.inputMint}:${params.outputMint}:${params.amountRaw}:${slippageBps}`;

    const now = Date.now();
    const cached = this.quoteCache.get(cacheKey);
    if (!params.fresh && cached && cached.expiresAt > now) {
      return cached.result;
    }

    if (!this.consumeBudget(priority)) {
      // When scan budget is saturated, serve a recently cached quote instead of failing rows
      if (
        !params.fresh &&
        cached &&
        now - cached.fetchedAt <= STALE_FALLBACK_TTL_MS
      ) {
        return cached.result;
      }
      return {
        status: 'provider_unavailable',
        reason: 'Jupiter quote budget saturated; retry shortly',
      };
    }

    const url = new URL(`${this.baseUrl}/quote`);
    url.searchParams.set('inputMint', params.inputMint);
    url.searchParams.set('outputMint', params.outputMint);
    url.searchParams.set('amount', params.amountRaw);
    url.searchParams.set('slippageBps', String(slippageBps));

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);

    try {
      const res = await this.fetchImpl(url.toString(), {
        headers: this.buildHeaders(),
        signal: controller.signal,
      });

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        let errorCode = '';
        try {
          const parsed = JSON.parse(text) as { errorCode?: string; error?: string };
          errorCode = String(parsed.errorCode || parsed.error || '').toUpperCase();
        } catch {
          errorCode = text.toUpperCase();
        }

        const isKnownNoRoute =
          errorCode.includes('NO_ROUTES_FOUND') ||
          errorCode.includes('COULD_NOT_FIND_ANY_ROUTE') ||
          errorCode.includes('TOKEN_NOT_TRADABLE') ||
          errorCode.includes('ROUTE_NOT_FOUND') ||
          errorCode.includes('NO ROUTE') ||
          errorCode.includes('NOT TRADABLE');

        if (isKnownNoRoute) {
          const noRoute: QuoteResult = {
            status: 'no_route',
            reason: 'No executable Jupiter route for full position',
          };
          this.cacheQuote(cacheKey, noRoute);
          return noRoute;
        }

        return {
          status: 'provider_unavailable',
          reason: `Jupiter quote HTTP ${res.status}`,
        };
      }

      const data = (await res.json()) as JupiterQuoteResponse;
      if (
        !data?.outAmount ||
        !data?.otherAmountThreshold ||
        !/^\d+$/.test(data.outAmount) ||
        !/^\d+$/.test(data.otherAmountThreshold)
      ) {
        return {
          status: 'no_route',
          reason: 'Incomplete route returned by Jupiter',
        };
      }

      if (BigInt(data.outAmount) <= 0n || BigInt(data.otherAmountThreshold) <= 0n) {
        const zeroOut: QuoteResult = {
          status: 'no_route',
          reason: 'Quote output is zero (position below minimum routable dust)',
        };
        this.cacheQuote(cacheKey, zeroOut);
        return zeroOut;
      }

      const routeLabels = Array.from(
        new Set(
          (data.routePlan ?? [])
            .map((step) => step.swapInfo?.label)
            .filter((label): label is string => Boolean(label))
        )
      );

      const impactNum =
        data.priceImpactPct !== undefined ? Number(data.priceImpactPct) : NaN;

      const fetchedAt = Date.now();
      const ok: QuoteResult = {
        status: 'ok',
        quoteResponse: data,
        inAmountRaw: data.inAmount,
        outAmountRaw: data.outAmount,
        minOutRaw: data.otherAmountThreshold,
        priceImpactPct: Number.isFinite(impactNum) ? impactNum : null,
        routeLabels,
        fetchedAt,
      };
      this.cacheQuote(cacheKey, ok, fetchedAt);
      return ok;
    } catch (err) {
      return {
        status: 'provider_unavailable',
        reason: err instanceof Error ? err.message : 'Jupiter quote network error',
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  private cacheQuote(key: string, result: QuoteResult, fetchedAt = Date.now()): void {
    if (this.quoteCache.size >= MAX_QUOTE_CACHE_ENTRIES) {
      const oldest = this.quoteCache.keys().next().value;
      if (oldest !== undefined) this.quoteCache.delete(oldest);
    }
    this.quoteCache.set(key, {
      result,
      fetchedAt,
      expiresAt: fetchedAt + QUOTE_CACHE_TTL_MS,
    });
  }

  async buildSwapTransaction(params: {
    quoteResponse: JupiterQuoteResponse;
    userPublicKey: string;
    wrapAndUnwrapSol?: boolean;
  }): Promise<{
    swapTransactionBase64: string;
    lastValidBlockHeight: number | null;
    prioritizationFeeLamports: number | null;
    maxPriorityFeeLamports: number;
  }> {
    if (!this.consumeBudget('swap')) {
      throw new Error('Jupiter swap budget saturated; retry in a moment');
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);

    try {
      const res = await this.fetchImpl(`${this.baseUrl}/swap`, {
        method: 'POST',
        headers: this.buildHeaders(),
        body: JSON.stringify({
          quoteResponse: params.quoteResponse,
          userPublicKey: params.userPublicKey,
          wrapAndUnwrapSol: params.wrapAndUnwrapSol ?? true,
          dynamicComputeUnitLimit: true,
          dynamicSlippage: false,
          prioritizationFeeLamports: {
            priorityLevelWithMaxLamports: {
              maxLamports: MAX_PRIORITY_FEE_LAMPORTS,
              priorityLevel: 'medium',
            },
          },
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`Jupiter swap build HTTP ${res.status}: ${text.slice(0, 180)}`);
      }

      const payload = (await res.json()) as {
        swapTransaction?: string;
        lastValidBlockHeight?: number;
        prioritizationFeeLamports?: number;
      };

      if (!payload.swapTransaction) {
        throw new Error('Jupiter swap response missing swapTransaction');
      }

      return {
        swapTransactionBase64: payload.swapTransaction,
        lastValidBlockHeight: payload.lastValidBlockHeight ?? null,
        prioritizationFeeLamports: payload.prioritizationFeeLamports ?? null,
        maxPriorityFeeLamports: MAX_PRIORITY_FEE_LAMPORTS,
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}
