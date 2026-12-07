import * as Notifications from 'expo-notifications'
import { Platform } from 'react-native'

export const EXITGUARDS_ALERT_CHANNEL_ID = 'exitguards-alerts'

export type NotificationPermissionState = 'unknown' | 'granted' | 'denied'

export interface PushSetupResult {
  permission: NotificationPermissionState
  pushToken: string | null
  statusMessage: string
}

export interface DeepLinkTarget {
  mint: string
  isDemo: boolean
  wallet?: string
}

const BASE58_MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const DEVICE_PUSH_TOKEN_TIMEOUT_MS = 4_000

async function getDevicePushTokenBounded(): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | null = null
  try {
    const tokenResult = await Promise.race([
      Notifications.getDevicePushTokenAsync(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('FCM token request timed out')), DEVICE_PUSH_TOKEN_TIMEOUT_MS)
      }),
    ])
    return typeof tokenResult?.data === 'string' ? tokenResult.data : null
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export function configureForegroundNotifications(): void {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldPlaySound: true,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  })
}

/**
 * Always create the Android notification channel BEFORE requesting permissions
 * or fetching push tokens so Android 13+ never drops or silences alerts.
 */
export async function ensureNotificationChannel(): Promise<void> {
  if (Platform.OS !== 'android') return
  await Notifications.setNotificationChannelAsync(EXITGUARDS_ALERT_CHANNEL_ID, {
    name: 'ExitGuards Reserve Alerts',
    importance: Notifications.AndroidImportance.MAX,
    vibrationPattern: [0, 250, 250, 250],
    lightColor: '#5EE08D',
  })
}

/**
 * Checks existing notification permission & fetches FCM token WITHOUT prompting
 * the OS permission dialog, so first-time users are never surprised on launch.
 */
export async function checkExistingNotificationSetup(): Promise<PushSetupResult> {
  await ensureNotificationChannel()
  const existing = await Notifications.getPermissionsAsync()

  if (existing.status === 'denied') {
    return {
      permission: 'denied',
      pushToken: null,
      statusMessage: 'Notifications are off. Enable them in Android Settings to receive pool drop alerts.',
    }
  }

  if (existing.status !== 'granted') {
    return {
      permission: 'unknown',
      pushToken: null,
      statusMessage: 'Enable notifications to get alerted if watched pool liquidity drops 20%.',
    }
  }

  try {
    const tokenStr = await getDevicePushTokenBounded()
    if (tokenStr) {
      return {
        permission: 'granted',
        pushToken: tokenStr,
        statusMessage: 'Notifications granted & FCM device token ready.',
      }
    }
    return {
      permission: 'granted',
      pushToken: null,
      statusMessage: 'Local alerts ready. Remote FCM token unavailable on this device.',
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'FCM unavailable'
    return {
      permission: 'granted',
      pushToken: null,
      statusMessage: `Local alerts ready (FCM unavailable: ${msg.slice(0, 80)})`,
    }
  }
}

export async function initializeNotificationsAndPushToken(): Promise<PushSetupResult> {
  await ensureNotificationChannel()

  const existing = await Notifications.getPermissionsAsync()
  let finalStatus = existing.status

  if (finalStatus !== 'granted') {
    const requested = await Notifications.requestPermissionsAsync()
    finalStatus = requested.status
  }

  if (finalStatus !== 'granted') {
    return {
      permission: 'denied',
      pushToken: null,
      statusMessage:
        'Notification permission denied. Local and remote alerts are disabled until enabled in Android Settings.',
    }
  }

  try {
    const tokenStr = await getDevicePushTokenBounded()
    if (tokenStr) {
      return {
        permission: 'granted',
        pushToken: tokenStr,
        statusMessage: 'Notifications granted & FCM device token ready.',
      }
    }
    return {
      permission: 'granted',
      pushToken: null,
      statusMessage: 'Local alerts ready. Remote FCM token unavailable on this device.',
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'FCM unavailable'
    return {
      permission: 'granted',
      pushToken: null,
      statusMessage: `Local alerts ready (FCM unavailable: ${msg.slice(0, 80)})`,
    }
  }
}

export async function scheduleLocalTestAlert(params: {
  mint: string
  symbol?: string
  isDemo?: boolean
  wallet?: string
  delaySeconds?: number
}): Promise<string> {
  await ensureNotificationChannel()

  const existing = await Notifications.getPermissionsAsync()
  let status = existing.status
  if (status !== 'granted') {
    const req = await Notifications.requestPermissionsAsync()
    status = req.status
  }

  if (status !== 'granted') {
    throw new Error('Notification permission denied. Enable notifications in Android Settings to test alerts.')
  }

  const label = params.symbol || `${params.mint.slice(0, 4)}...${params.mint.slice(-4)}`
  const query = new URLSearchParams()
  if (params.isDemo) query.set('isDemo', '1')
  if (params.wallet) query.set('wallet', params.wallet)
  const qs = query.toString()
  const seconds = Math.max(1, Math.round(params.delaySeconds ?? 5))
  const timeIntervalType = Notifications.SchedulableTriggerInputTypes?.TIME_INTERVAL ?? ('timeInterval' as const)

  return Notifications.scheduleNotificationAsync({
    content: {
      title: `Exit Guards Alert: ${label} pool -20%`,
      body: 'Simulated liquidity drop. Tap to inspect live exit quote.',
      priority: Notifications.AndroidNotificationPriority?.MAX ?? 'max',
      data: {
        mint: params.mint,
        url: `exitguards://holding/${params.mint}${qs ? `?${qs}` : ''}`,
        isDemo: params.isDemo ? '1' : '0',
        wallet: params.wallet || '',
        isTestAlert: 'true',
      },
    },
    trigger:
      Platform.OS === 'android'
        ? {
            type: timeIntervalType,
            channelId: EXITGUARDS_ALERT_CHANNEL_ID,
            seconds,
            repeats: false,
          }
        : {
            type: timeIntervalType,
            seconds,
            repeats: false,
          },
  })
}

export function extractDeepLinkMintFromData(data: Record<string, unknown> | undefined | null): string | null {
  return extractDeepLinkTargetFromData(data)?.mint ?? null
}

export function extractDeepLinkTargetFromData(data: Record<string, unknown> | undefined | null): DeepLinkTarget | null {
  if (!data) return null

  const rawMint = typeof data.mint === 'string' ? data.mint.trim() : ''
  const rawUrl = typeof data.url === 'string' ? data.url.trim() : ''
  const mint = BASE58_MINT_RE.test(rawMint) ? rawMint : extractDeepLinkMintFromUrl(rawUrl)

  if (!mint) return null

  const rawWallet = typeof data.wallet === 'string' ? data.wallet.trim() : ''
  const wallet = BASE58_MINT_RE.test(rawWallet) ? rawWallet : undefined
  const isDemo = data.isDemo === '1' || data.isDemo === true

  return { mint, isDemo, wallet }
}

export function extractDeepLinkMintFromUrl(url: string | null | undefined): string | null {
  if (!url) return null
  const match = url.match(/exitguards:\/\/holding\/([1-9A-HJ-NP-Za-km-z]{32,44})/i)
  if (match && BASE58_MINT_RE.test(match[1])) {
    return match[1]
  }
  return null
}
