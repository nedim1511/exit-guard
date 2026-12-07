export type OutputMintSymbol = 'USDC' | 'SOL' | 'SKR'

export function getOutputMintDecimals(symbol: OutputMintSymbol): number {
  return symbol === 'SOL' ? 9 : 6
}

export type HoldingQuoteStatus =
  | 'executable'
  | 'no_route'
  | 'no_balance'
  | 'already_in_output'
  | 'missing_reference_price'
  | 'provider_unavailable'
  | 'quote_expired'
  | 'frozen'

export interface PinnedPoolSummary {
  poolAddress: string
  poolName: string | null
  poolCreatedAt: string | null
  baselineReserveUsd: number | null
  baselineAt: string | null
  currentReserveUsd: number | null
  lastCheckedAt: string | null
  reserveChangePct: number | null
  baselineResetReason?: string
}

export interface ReserveSnapshotPoint {
  reserveUsd: number
  priceUsd: number | null
  capturedAt: string
}

export interface HoldingWatchState {
  isWatched: boolean
  thresholdPct: number
  lastAlertedAt: string | null
}

export interface ScannedHolding {
  mint: string
  symbol: string
  name: string
  decimals: number
  imageUrl: string | null
  tokenProgram: 'spl' | 'token-2022'
  rawBalance: string
  spendableRaw: string
  spendableUi: number
  isFrozen: boolean
  hasNonAtaBalance?: boolean
  referencePriceUsd: number | null
  referenceValueUsd: number | null
  outputMint: string
  outputSymbol: OutputMintSymbol
  outputPriceUsd?: number | null
  executableOutRaw: string | null
  executableOutUi: number | null
  executableValueUsd: number | null
  minOutRaw: string | null
  minOutUi: number | null
  exitGapPct: number | null
  priceImpactPct: number | null
  routeLabels: string[]
  quoteExpiresAt: string | null
  quoteTtlMs?: number | null
  status: HoldingQuoteStatus
  statusReason: string | null
  pinnedPool: PinnedPoolSummary | null
  watch: HoldingWatchState
  reserveHistory: ReserveSnapshotPoint[]
}

export interface WalletScanResponse {
  walletPubkey: string
  isDemo: boolean
  outputMint: string
  outputSymbol: OutputMintSymbol
  outputPriceUsd: number | null
  scannedAt: string
  totalSplHoldings: number
  alreadyInOutputCount?: number
  returnedCount: number
  attribution: string
  holdings: ScannedHolding[]
}

export interface SwapBuildResponse {
  swapTransactionBase64: string
  txMessageHash: string | null
  lastValidBlockHeight: number | null
  prioritizationFeeLamports: number | null
  maxPriorityFeeLamports?: number
  simulation: {
    ok: boolean
    unitsConsumed: number | null
  }
  quote: {
    inputMint: string
    outputMint: string
    outputSymbol: OutputMintSymbol
    inAmountRaw: string
    inAmountUi: number
    expectedOutRaw: string
    expectedOutUi: number
    minOutRaw: string
    minOutUi: number
    priceImpactPct: number | null
    routeLabels: string[]
    slippageBps: number
    expiresAt: string
  }
}

export interface SwapVerifyResponse {
  status: 'pending' | 'confirmed' | 'failed' | 'unverified' | 'expired'
  signature: string
  slot?: number
  blockTime?: number | null
  outputMint?: string
  outputSymbol: OutputMintSymbol
  outputDecimals?: number
  creditedRaw?: string
  creditedUi?: number
  inputMint?: string
  spentRaw?: string
  explorerUrl: string
  reason?: string
  err?: unknown
}

export interface HealthResponse {
  ok: boolean
  service: string
  timestamp: string
  polledPools: number
  fcmEnabled: boolean
  fcmStatusReason: string | null
  solanaSlot: number | null
}
