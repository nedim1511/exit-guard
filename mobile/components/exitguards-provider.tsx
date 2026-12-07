import AsyncStorage from '@react-native-async-storage/async-storage'
import * as Notifications from 'expo-notifications'
import { fromUint8Array } from 'js-base64'
import React, {
  createContext,
  PropsWithChildren,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { AppState } from 'react-native'
import { useSeekerWallet } from '@/components/seeker-wallet-provider'
import { DEFAULT_API_BASE_URL, SAMPLE_DEEP_LINK_MINT, SAMPLE_DEMO_WALLET } from '@/constants/app-config'
import {
  ApiError,
  logoutAuthSession,
  requestAuthChallenge,
  sendRemoteTestPush,
  syncSessionPushToken,
  verifyAuthSession,
} from '@/lib/api'
import {
  checkExistingNotificationSetup,
  initializeNotificationsAndPushToken,
  NotificationPermissionState,
  scheduleLocalTestAlert,
} from '@/lib/notifications'
import type { OutputMintSymbol } from '@/lib/types'

const STORAGE_API_URL = 'exitguards.apiBaseUrl'
const STORAGE_SESSION = 'exitguards.session'
const STORAGE_ONBOARDING = 'exitguards.onboardingCompleted'

interface StoredSession {
  apiBaseUrl: string
  walletPubkey: string
  sessionToken: string
  verifiedAt: string
  expiresAt?: string
}

export interface ExitGuardsContextValue {
  apiBaseUrl: string
  setApiBaseUrl: (next: string) => Promise<void>
  outputMint: OutputMintSymbol
  setOutputMint: (next: OutputMintSymbol) => void
  demoMode: boolean
  setDemoMode: (next: boolean) => void
  isHydrating: boolean
  onboardingCompleted: boolean
  completeOnboarding: () => Promise<void>
  replayOnboarding: () => Promise<void>
  sessionToken: string | null
  verifiedWallet: string | null
  verifiedAt: string | null
  isSessionVerified: boolean
  isSigningSession: boolean
  signSession: () => Promise<StoredSession>
  clearSession: () => Promise<void>
  notificationPermission: NotificationPermissionState
  pushToken: string | null
  pushStatusMessage: string
  refreshPushSetup: () => Promise<void>
  triggerLocalTestAlert: (opts?: {
    mint?: string
    symbol?: string
    isDemo?: boolean
    wallet?: string
    delaySeconds?: number
  }) => Promise<string>
  triggerRemoteTestAlert: (mint?: string) => Promise<{
    sent: boolean
    provider: string
    reason?: string
    messageId?: string
  }>
}

const ExitGuardsContext = createContext<ExitGuardsContextValue>({} as ExitGuardsContextValue)

export function useExitGuards() {
  return useContext(ExitGuardsContext)
}

export function ExitGuardsProvider({ children }: PropsWithChildren) {
  const { account, isRestoring, signMessages } = useSeekerWallet()

  const [apiBaseUrl, setApiBaseUrlState] = useState(DEFAULT_API_BASE_URL)
  const [outputMint, setOutputMint] = useState<OutputMintSymbol>('USDC')
  const [demoMode, setDemoMode] = useState(false)
  const [isHydrating, setIsHydrating] = useState(true)
  const [onboardingCompleted, setOnboardingCompleted] = useState(false)
  const [session, setSession] = useState<StoredSession | null>(null)
  const [isSigningSession, setIsSigningSession] = useState(false)

  const [notificationPermission, setNotificationPermission] = useState<NotificationPermissionState>('unknown')
  const [pushToken, setPushToken] = useState<string | null>(null)
  const [pushStatusMessage, setPushStatusMessage] = useState(
    'Notification channel ready; tap Test Alert or Enable Alerts.',
  )
  const [syncRetryTick, setSyncRetryTick] = useState(0)

  const notificationPermissionRef = useRef<NotificationPermissionState>('unknown')
  const pushTokenVersionRef = useRef(0)
  const lastSyncedPushKey = useRef<string | null>(null)
  const activeSessionRef = useRef<StoredSession | null>(null)
  const pushTokenRef = useRef<string | null>(null)
  const apiBaseUrlRef = useRef(apiBaseUrl)
  const syncInFlightRef = useRef(false)
  const pendingSyncTargetRef = useRef<{ apiBaseUrl: string; sessionToken: string; pushToken: string } | null>(null)
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const retryAttemptRef = useRef(0)
  const isMountedRef = useRef(true)
  const sessionGenRef = useRef(0)
  const lastAccountAddressRef = useRef<string | undefined>(account?.address)

  useEffect(() => {
    if (lastAccountAddressRef.current !== account?.address) {
      lastAccountAddressRef.current = account?.address
      sessionGenRef.current += 1
      lastSyncedPushKey.current = null
    }
  }, [account?.address])

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current)
        retryTimerRef.current = null
      }
    }
  }, [])

  // 1. Hydrate local storage independently so a blocked permission dialog never stalls hydration.
  useEffect(() => {
    let active = true
    void (async () => {
      try {
        const [savedUrl, savedSessionRaw, savedOnboarding] = await Promise.all([
          AsyncStorage.getItem(STORAGE_API_URL),
          AsyncStorage.getItem(STORAGE_SESSION),
          AsyncStorage.getItem(STORAGE_ONBOARDING),
        ])
        if (!active) return
        if (savedUrl && (__DEV__ || process.env.EXPO_PUBLIC_ALLOW_URL_SWITCH === 'true')) {
          setApiBaseUrlState(savedUrl)
        }
        if (savedSessionRaw) {
          const parsed = JSON.parse(savedSessionRaw) as StoredSession
          const parsedExpiresMs = parsed?.expiresAt ? Date.parse(parsed.expiresAt) : NaN
          const alreadyExpired = Number.isFinite(parsedExpiresMs) && parsedExpiresMs <= Date.now()
          if (parsed?.sessionToken && parsed?.walletPubkey && parsed?.apiBaseUrl && !alreadyExpired) {
            setSession(parsed)
          } else if (alreadyExpired) {
            void AsyncStorage.removeItem(STORAGE_SESSION).catch(() => {})
          }
        }
        if (savedOnboarding === '1') {
          setOnboardingCompleted(true)
        }
      } catch {
        // Ignore storage hydration errors
      } finally {
        if (active) setIsHydrating(false)
      }
    })()
    return () => {
      active = false
    }
  }, [])

  // 2. Silently check existing notification permission + FCM token without prompting on launch.
  useEffect(() => {
    let active = true
    const startVersion = pushTokenVersionRef.current
    void (async () => {
      try {
        const pushRes = await checkExistingNotificationSetup()
        if (!active) return
        notificationPermissionRef.current = pushRes.permission
        setNotificationPermission(pushRes.permission)
        // Never let a stale initialization result overwrite a newer push-token rotation event.
        if (pushTokenVersionRef.current === startVersion) {
          setPushToken(pushRes.pushToken)
          setPushStatusMessage(pushRes.statusMessage)
        } else if (pushRes.permission === 'granted') {
          setPushStatusMessage('Notifications granted & FCM device token ready.')
        } else {
          setPushStatusMessage(pushRes.statusMessage)
        }
      } catch {
        // Non-fatal
      }
    })()
    const tokenSub = Notifications.addPushTokenListener((event) => {
      if (!active) return
      const nextToken = typeof event?.data === 'string' ? event.data : null
      if (nextToken) {
        pushTokenVersionRef.current += 1
        setPushToken(nextToken)
        if (notificationPermissionRef.current === 'granted') {
          setPushStatusMessage('Notifications granted & FCM device token ready.')
        }
      }
    })
    return () => {
      active = false
      tokenSub.remove()
    }
  }, [])

  const refreshPushSetup = useCallback(async () => {
    const startVersion = pushTokenVersionRef.current
    const res = await initializeNotificationsAndPushToken()
    notificationPermissionRef.current = res.permission
    setNotificationPermission(res.permission)
    if (pushTokenVersionRef.current === startVersion) {
      setPushToken(res.pushToken)
      setPushStatusMessage(res.statusMessage)
    } else if (res.permission === 'granted') {
      setPushStatusMessage('Notifications granted & FCM device token ready.')
    } else {
      setPushStatusMessage(res.statusMessage)
    }
    setSyncRetryTick((n) => n + 1)
  }, [])

  const completeOnboarding = useCallback(async () => {
    setOnboardingCompleted(true)
    await AsyncStorage.setItem(STORAGE_ONBOARDING, '1').catch(() => {})
  }, [])

  const replayOnboarding = useCallback(async () => {
    setOnboardingCompleted(false)
    await AsyncStorage.removeItem(STORAGE_ONBOARDING).catch(() => {})
  }, [])

  const clearSession = useCallback(async () => {
    sessionGenRef.current += 1
    const prevSession = activeSessionRef.current
    lastSyncedPushKey.current = null
    pendingSyncTargetRef.current = null
    setSession(null)
    await AsyncStorage.removeItem(STORAGE_SESSION).catch(() => {})
    if (prevSession?.sessionToken) {
      void logoutAuthSession(prevSession.apiBaseUrl, prevSession.sessionToken).catch(() => {})
    }
  }, [])

  // Bind session strictly to BOTH (apiBaseUrl, walletPubkey).
  const activeSession =
    account && session && session.walletPubkey === account.address && session.apiBaseUrl === apiBaseUrl
      ? session
      : null

  // Automatically expire a persisted session when its expiresAt deadline passes.
  useEffect(() => {
    if (!session?.expiresAt) return
    const expiresMs = Date.parse(session.expiresAt)
    if (!Number.isFinite(expiresMs)) return
    const remaining = expiresMs - Date.now()
    const expireNow = () => {
      setSession((curr) => (curr?.sessionToken === session.sessionToken ? null : curr))
      void AsyncStorage.removeItem(STORAGE_SESSION).catch(() => {})
    }
    if (remaining <= 0) {
      const id = setTimeout(expireNow, 0)
      return () => clearTimeout(id)
    }
    // Cap timer delay to 24h to avoid JS 32-bit setTimeout overflow
    const id = setTimeout(expireNow, Math.min(remaining, 24 * 60 * 60 * 1000))
    return () => clearTimeout(id)
  }, [session?.expiresAt, session?.sessionToken])

  useEffect(() => {
    activeSessionRef.current = activeSession
    pushTokenRef.current = pushToken
    apiBaseUrlRef.current = apiBaseUrl
  }, [activeSession, apiBaseUrl, pushToken])

  const flushPushTokenSync = useCallback(async () => {
    if (syncInFlightRef.current) return
    syncInFlightRef.current = true
    try {
      while (pendingSyncTargetRef.current && isMountedRef.current) {
        const target = pendingSyncTargetRef.current
        pendingSyncTargetRef.current = null

        const syncKey = `${target.apiBaseUrl}:${target.sessionToken}:${target.pushToken}`
        if (lastSyncedPushKey.current === syncKey) {
          continue
        }

        // Skip if session already changed before this request started
        if (
          activeSessionRef.current?.sessionToken !== target.sessionToken ||
          apiBaseUrlRef.current !== target.apiBaseUrl
        ) {
          continue
        }

        try {
          await syncSessionPushToken(target.apiBaseUrl, {
            sessionToken: target.sessionToken,
            pushToken: target.pushToken,
          })
          // Only mark this key as synced if no newer token replaced it while in flight
          if (!pendingSyncTargetRef.current) {
            lastSyncedPushKey.current = syncKey
          }
          retryAttemptRef.current = 0
          if (retryTimerRef.current) {
            clearTimeout(retryTimerRef.current)
            retryTimerRef.current = null
          }
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) {
            // Definitive auth rejection: clear ONLY if the rejected session is still active.
            if (
              isMountedRef.current &&
              activeSessionRef.current?.sessionToken === target.sessionToken &&
              activeSessionRef.current?.apiBaseUrl === target.apiBaseUrl
            ) {
              setSession((curr) =>
                curr && curr.sessionToken === target.sessionToken && curr.apiBaseUrl === target.apiBaseUrl
                  ? null
                  : curr,
              )
              void AsyncStorage.removeItem(STORAGE_SESSION).catch(() => {})
            }
            continue
          }

          // Transient failure: schedule bounded backoff retry if still matching and no newer target queued.
          if (
            isMountedRef.current &&
            !pendingSyncTargetRef.current &&
            activeSessionRef.current?.sessionToken === target.sessionToken &&
            apiBaseUrlRef.current === target.apiBaseUrl &&
            pushTokenRef.current === target.pushToken &&
            retryAttemptRef.current < 5
          ) {
            const delayMs = Math.min(30_000, 2_000 * 2 ** retryAttemptRef.current)
            retryAttemptRef.current += 1
            if (retryTimerRef.current) {
              clearTimeout(retryTimerRef.current)
            }
            retryTimerRef.current = setTimeout(() => {
              retryTimerRef.current = null
              if (isMountedRef.current) {
                setSyncRetryTick((n) => n + 1)
              }
            }, delayMs)
          }
        }
      }
    } finally {
      syncInFlightRef.current = false
    }
  }, [])

  // Retry unsynced push tokens whenever the app returns to foreground.
  useEffect(() => {
    const sub = AppState?.addEventListener?.('change', (state) => {
      if (state === 'active') {
        retryAttemptRef.current = 0
        setSyncRetryTick((n) => n + 1)
      }
    })
    return () => {
      sub?.remove?.()
    }
  }, [])

  // Keep verified session synced with the latest FCM device token in strict sequential order.
  useEffect(() => {
    if (!activeSession || !pushToken) return
    const syncKey = `${apiBaseUrl}:${activeSession.sessionToken}:${pushToken}`
    // If another sync is currently in flight (e.g. A -> B -> A rotation), still queue A
    // so it reconciles after B finishes instead of leaving the server on B.
    if (lastSyncedPushKey.current === syncKey && !syncInFlightRef.current) return

    pendingSyncTargetRef.current = {
      apiBaseUrl,
      sessionToken: activeSession.sessionToken,
      pushToken,
    }
    void flushPushTokenSync()
  }, [activeSession, apiBaseUrl, flushPushTokenSync, pushToken, syncRetryTick])

  // Only prune persisted session once SeekerConnect.restore() has settled and wallet/origin mismatches.
  useEffect(() => {
    if (isRestoring || !session) return
    const mismatchWallet = account && session.walletPubkey !== account.address
    const mismatchOrigin = session.apiBaseUrl !== apiBaseUrl
    if (mismatchWallet || mismatchOrigin) {
      void AsyncStorage.removeItem(STORAGE_SESSION).catch(() => {})
    }
  }, [account, apiBaseUrl, isRestoring, session])

  const setApiBaseUrl = useCallback(async (next: string) => {
    const cleaned = next.trim().replace(/\/+$/, '')
    sessionGenRef.current += 1
    lastSyncedPushKey.current = null
    setApiBaseUrlState(cleaned)
    setSession(null)
    await Promise.all([
      AsyncStorage.setItem(STORAGE_API_URL, cleaned).catch(() => {}),
      AsyncStorage.removeItem(STORAGE_SESSION).catch(() => {}),
    ])
  }, [])

  const signSession = useCallback(async () => {
    if (!account) {
      throw new Error('Connect a wallet first before signing session verification.')
    }
    const startGen = sessionGenRef.current
    const targetWallet = account.address
    const targetOrigin = apiBaseUrl
    setIsSigningSession(true)
    try {
      const challenge = await requestAuthChallenge(targetOrigin, targetWallet)
      const messageBytes = new TextEncoder().encode(challenge.message)
      const signedBytes = await signMessages(messageBytes)
      const signatureBase64 = fromUint8Array(signedBytes)

      const verified = await verifyAuthSession(targetOrigin, {
        walletPubkey: targetWallet,
        nonce: challenge.nonce,
        signatureBase64,
        pushToken: pushTokenRef.current,
      })

      const nextSession: StoredSession = {
        apiBaseUrl: targetOrigin,
        walletPubkey: verified.walletPubkey,
        sessionToken: verified.sessionToken,
        verifiedAt: verified.verifiedAt,
        ...(verified.expiresAt ? { expiresAt: verified.expiresAt } : {}),
      }

      // Discard stale sign-in completion if wallet disconnected, switched, or origin changed mid-flight
      if (
        !isMountedRef.current ||
        sessionGenRef.current !== startGen ||
        apiBaseUrlRef.current !== targetOrigin
      ) {
        void logoutAuthSession(targetOrigin, nextSession.sessionToken).catch(() => {})
        throw new Error('Wallet or backend changed while signing; please sign in again.')
      }

      if (verified.pushRegistered && pushTokenRef.current) {
        lastSyncedPushKey.current = `${targetOrigin}:${nextSession.sessionToken}:${pushTokenRef.current}`
      }
      setSession(nextSession)
      await AsyncStorage.setItem(STORAGE_SESSION, JSON.stringify(nextSession))
      return nextSession
    } finally {
      if (isMountedRef.current) {
        setIsSigningSession(false)
      }
    }
  }, [account, apiBaseUrl, signMessages])

  const triggerLocalTestAlert = useCallback(
    async (opts?: { mint?: string; symbol?: string; isDemo?: boolean; wallet?: string; delaySeconds?: number }) => {
      const targetMint = opts?.mint || SAMPLE_DEEP_LINK_MINT
      const useDemo = opts?.isDemo ?? (demoMode || !account)
      const targetWallet = opts?.wallet || (useDemo ? SAMPLE_DEMO_WALLET : account?.address)
      const id = await scheduleLocalTestAlert({
        mint: targetMint,
        symbol: opts?.symbol,
        isDemo: useDemo,
        wallet: targetWallet,
        delaySeconds: opts?.delaySeconds,
      })
      await refreshPushSetup()
      return id
    },
    [account, demoMode, refreshPushSetup],
  )

  const triggerRemoteTestAlert = useCallback(
    async (mint?: string) => {
      const targetMint = mint || SAMPLE_DEEP_LINK_MINT
      return sendRemoteTestPush(apiBaseUrl, {
        walletPubkey: account?.address,
        mint: targetMint,
        sessionToken: activeSession?.sessionToken ?? null,
      })
    },
    [account?.address, activeSession?.sessionToken, apiBaseUrl],
  )

  const isSessionVerified = Boolean(activeSession)

  const value = useMemo<ExitGuardsContextValue>(
    () => ({
      apiBaseUrl,
      setApiBaseUrl,
      outputMint,
      setOutputMint,
      demoMode,
      setDemoMode,
      isHydrating,
      onboardingCompleted,
      completeOnboarding,
      replayOnboarding,
      sessionToken: activeSession?.sessionToken ?? null,
      verifiedWallet: activeSession?.walletPubkey ?? null,
      verifiedAt: activeSession?.verifiedAt ?? null,
      isSessionVerified,
      isSigningSession,
      signSession,
      clearSession,
      notificationPermission,
      pushToken,
      pushStatusMessage,
      refreshPushSetup,
      triggerLocalTestAlert,
      triggerRemoteTestAlert,
    }),
    [
      activeSession,
      apiBaseUrl,
      clearSession,
      completeOnboarding,
      demoMode,
      isHydrating,
      isSessionVerified,
      isSigningSession,
      notificationPermission,
      onboardingCompleted,
      outputMint,
      pushStatusMessage,
      pushToken,
      refreshPushSetup,
      replayOnboarding,
      setApiBaseUrl,
      signSession,
      triggerLocalTestAlert,
      triggerRemoteTestAlert,
    ],
  )

  return <ExitGuardsContext.Provider value={value}>{children}</ExitGuardsContext.Provider>
}
