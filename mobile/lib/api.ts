import type {
  HealthResponse,
  OutputMintSymbol,
  ScannedHolding,
  SwapBuildResponse,
  SwapVerifyResponse,
  WalletScanResponse,
} from './types'

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
    public readonly retryAfterMs?: number,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

function parseRetryAfterMs(headerVal: string | null): number | undefined {
  if (!headerVal) return undefined
  const seconds = Number(headerVal)
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.round(seconds * 1000)
  }
  const parsedDate = Date.parse(headerVal)
  if (Number.isFinite(parsedDate)) {
    const delta = parsedDate - Date.now()
    if (delta > 0) return delta
  }
  return undefined
}

async function apiJson<T>(baseUrl: string, path: string, init?: RequestInit): Promise<T> {
  const cleanBase = baseUrl.replace(/\/+$/, '')
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 20_000)

  try {
    const res = await fetch(`${cleanBase}${path}`, {
      ...init,
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        ...(init?.headers ?? {}),
      },
      signal: controller.signal,
    })

    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
    if (!res.ok) {
      throw new ApiError(
        String(data.error || `Request failed (${res.status})`),
        res.status,
        typeof data.code === 'string' ? data.code : undefined,
        parseRetryAfterMs(res.headers?.get?.('retry-after') ?? null),
      )
    }
    return data as T
  } catch (err) {
    if (err instanceof ApiError) throw err
    if (err instanceof Error && err.name === 'AbortError') {
      throw new ApiError('Backend request timed out', 504, 'TIMEOUT')
    }
    throw new ApiError(err instanceof Error ? err.message : 'Network error connecting to backend', 0, 'NETWORK_ERROR')
  } finally {
    clearTimeout(timeout)
  }
}

export function fetchHealth(baseUrl: string): Promise<HealthResponse> {
  return apiJson<HealthResponse>(baseUrl, '/health')
}

export function fetchDemoScan(baseUrl: string, outputMint: OutputMintSymbol): Promise<WalletScanResponse> {
  return apiJson<WalletScanResponse>(baseUrl, `/api/demo/scan?outputMint=${encodeURIComponent(outputMint)}`)
}

export function fetchWalletScan(
  baseUrl: string,
  walletPubkey: string,
  outputMint: OutputMintSymbol,
  sessionToken?: string | null,
): Promise<WalletScanResponse> {
  const headers: Record<string, string> = {}
  if (sessionToken) {
    headers['x-session-token'] = sessionToken
  }
  return apiJson<WalletScanResponse>(
    baseUrl,
    `/api/wallet/${encodeURIComponent(walletPubkey)}/scan?outputMint=${encodeURIComponent(outputMint)}`,
    sessionToken ? { headers } : undefined,
  )
}

export async function fetchHoldingDetail(
  baseUrl: string,
  mint: string,
  options: { walletPubkey?: string; outputMint: OutputMintSymbol; sessionToken?: string | null },
): Promise<{ attribution: string; outputPriceUsd?: number | null; holding: ScannedHolding }> {
  const qs = new URLSearchParams({ outputMint: options.outputMint })
  if (options.walletPubkey) {
    qs.set('wallet', options.walletPubkey)
  }
  const headers: Record<string, string> = {}
  if (options.sessionToken) {
    headers['x-session-token'] = options.sessionToken
  }
  return apiJson<{ attribution: string; outputPriceUsd?: number | null; holding: ScannedHolding }>(
    baseUrl,
    `/api/holding/${encodeURIComponent(mint)}?${qs.toString()}`,
    options.sessionToken ? { headers } : undefined,
  )
}

export function requestAuthChallenge(
  baseUrl: string,
  walletPubkey: string,
): Promise<{ walletPubkey: string; nonce: string; message: string; expiresAt: string }> {
  return apiJson(baseUrl, '/api/auth/challenge', {
    method: 'POST',
    body: JSON.stringify({ walletPubkey }),
  })
}

export function verifyAuthSession(
  baseUrl: string,
  payload: {
    walletPubkey: string
    nonce: string
    signatureBase64: string
    pushToken?: string | null
  },
): Promise<{
  ok: boolean
  sessionToken: string
  walletPubkey: string
  verifiedAt: string
  expiresAt?: string
  pushRegistered: boolean
}> {
  return apiJson(baseUrl, '/api/auth/verify-session', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function logoutAuthSession(
  baseUrl: string,
  sessionToken: string,
): Promise<{ ok: boolean; revoked: boolean }> {
  return apiJson(baseUrl, '/api/auth/logout', {
    method: 'POST',
    headers: { 'x-session-token': sessionToken },
  })
}

export function syncSessionPushToken(
  baseUrl: string,
  payload: {
    sessionToken: string
    pushToken: string
  },
): Promise<{ ok: boolean; pushRegistered: boolean }> {
  return apiJson(baseUrl, '/api/auth/push-token', {
    method: 'POST',
    headers: { 'x-session-token': payload.sessionToken },
    body: JSON.stringify({ pushToken: payload.pushToken }),
  })
}

export function buildSwapTx(
  baseUrl: string,
  payload: {
    walletPubkey: string
    inputMint: string
    outputMint: OutputMintSymbol
    amountRaw?: string
    expectedMinOutRaw: string
    slippageBps?: number
  },
): Promise<SwapBuildResponse> {
  return apiJson(baseUrl, '/api/swap/build', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function verifySwapReceipt(
  baseUrl: string,
  payload: {
    signature: string
    walletPubkey: string
    inputMint: string
    outputMint: OutputMintSymbol
    lastValidBlockHeight?: number | null
    txMessageHash?: string | null
  },
): Promise<SwapVerifyResponse> {
  return apiJson(baseUrl, '/api/swap/verify', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function registerWatch(
  baseUrl: string,
  payload: {
    walletPubkey: string
    mint: string
    sessionToken: string
    pushToken?: string | null
  },
) {
  return apiJson<{
    ok: boolean
    watch: {
      mint: string
      poolAddress: string
      poolName: string | null
      thresholdPct: number
      baselineReserveUsd: number | null
      baselineAt: string | null
      currentReserveUsd: number | null
      pushTokenRegistered: boolean
    }
  }>(baseUrl, '/api/watch', {
    method: 'POST',
    headers: { 'x-session-token': payload.sessionToken },
    body: JSON.stringify(payload),
  })
}

export function removeWatch(
  baseUrl: string,
  payload: {
    walletPubkey: string
    mint: string
    sessionToken: string
  },
) {
  return apiJson<{ ok: boolean; deleted: boolean }>(
    baseUrl,
    `/api/watch/${encodeURIComponent(payload.mint)}?wallet=${encodeURIComponent(payload.walletPubkey)}`,
    {
      method: 'DELETE',
      headers: { 'x-session-token': payload.sessionToken },
    },
  )
}

export function sendRemoteTestPush(
  baseUrl: string,
  payload: {
    walletPubkey?: string
    mint?: string
    sessionToken?: string | null
  },
): Promise<{
  sent: boolean
  provider: 'fcm' | 'expo' | 'unconfigured'
  messageId?: string
  reason?: string
}> {
  const headers: Record<string, string> = {}
  if (payload.sessionToken) {
    headers['x-session-token'] = payload.sessionToken
  }
  return apiJson(baseUrl, '/api/push/test', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      walletPubkey: payload.walletPubkey,
      mint: payload.mint,
      sessionToken: payload.sessionToken ?? undefined,
    }),
  })
}
