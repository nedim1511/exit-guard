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
    }
  | {
      status: 'no_route';
      reason: string;
    }
  | {
      status: 'provider_unavailable';
      reason: string;
    };

export class JupiterService {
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

  async getQuote(params: {
    inputMint: string;
    outputMint: string;
    amountRaw: string;
    slippageBps?: number;
  }): Promise<QuoteResult> {
    const slippageBps = params.slippageBps ?? 150;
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
        const lower = text.toLowerCase();
        if (
          res.status === 400 ||
          res.status === 404 ||
          lower.includes('no route') ||
          lower.includes('no_routes_found') ||
          lower.includes('not tradable') ||
          lower.includes('route not found')
        ) {
          return {
            status: 'no_route',
            reason: 'No executable Jupiter route for full position',
          };
        }
        return {
          status: 'provider_unavailable',
          reason: `Jupiter quote HTTP ${res.status}`,
        };
      }

      const data = (await res.json()) as JupiterQuoteResponse;
      if (!data?.outAmount || !data?.otherAmountThreshold) {
        return {
          status: 'no_route',
          reason: 'Incomplete route returned by Jupiter',
        };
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

      return {
        status: 'ok',
        quoteResponse: data,
        inAmountRaw: data.inAmount,
        outAmountRaw: data.outAmount,
        minOutRaw: data.otherAmountThreshold,
        priceImpactPct: Number.isFinite(impactNum) ? impactNum : null,
        routeLabels,
      };
    } catch (err) {
      return {
        status: 'provider_unavailable',
        reason: err instanceof Error ? err.message : 'Jupiter quote network error',
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  async buildSwapTransaction(params: {
    quoteResponse: JupiterQuoteResponse;
    userPublicKey: string;
  }): Promise<{
    swapTransactionBase64: string;
    lastValidBlockHeight: number | null;
    prioritizationFeeLamports: number | null;
  }> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);

    try {
      const res = await this.fetchImpl(`${this.baseUrl}/swap`, {
        method: 'POST',
        headers: this.buildHeaders(),
        body: JSON.stringify({
          quoteResponse: params.quoteResponse,
          userPublicKey: params.userPublicKey,
          wrapAndUnwrapSol: true,
          dynamicComputeUnitLimit: true,
          dynamicSlippage: false,
          prioritizationFeeLamports: 'auto',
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
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}
