import { beforeEach, describe, expect, it, vi } from 'vitest'

const callOrder: string[] = []

const notifMocks = vi.hoisted(() => ({
  setNotificationChannelAsync: vi.fn(),
  getPermissionsAsync: vi.fn(),
  requestPermissionsAsync: vi.fn(),
  getDevicePushTokenAsync: vi.fn(),
  scheduleNotificationAsync: vi.fn(),
  setNotificationHandler: vi.fn(),
}))

vi.mock('expo-notifications', () => ({
  AndroidImportance: { MAX: 5 },
  AndroidNotificationPriority: { MAX: 'max' },
  SchedulableTriggerInputTypes: { TIME_INTERVAL: 'timeInterval' },
  setNotificationChannelAsync: notifMocks.setNotificationChannelAsync,
  getPermissionsAsync: notifMocks.getPermissionsAsync,
  requestPermissionsAsync: notifMocks.requestPermissionsAsync,
  getDevicePushTokenAsync: notifMocks.getDevicePushTokenAsync,
  scheduleNotificationAsync: notifMocks.scheduleNotificationAsync,
  setNotificationHandler: notifMocks.setNotificationHandler,
}))

import {
  EXITGUARDS_ALERT_CHANNEL_ID,
  extractDeepLinkMintFromData,
  extractDeepLinkMintFromUrl,
  extractDeepLinkTargetFromData,
  initializeNotificationsAndPushToken,
  scheduleLocalTestAlert,
} from '@/lib/notifications'

const VALID_MINT = '5xpFkGq6bQ7YdBu55UNcqv75XUH3KMA5FqqtMgSupump'
const DEMO_WALLET = '95ddWCEqs7bX1vAPFXgAxNKmYkCvpQFiurCk4KWg2AST'

describe('Notifications & deep-link handling', () => {
  beforeEach(() => {
    callOrder.length = 0
    vi.clearAllMocks()

    notifMocks.setNotificationChannelAsync.mockImplementation(async () => {
      callOrder.push('channel')
      return {}
    })
    notifMocks.getPermissionsAsync.mockImplementation(async () => {
      callOrder.push('getPermissions')
      return { status: 'undetermined' }
    })
    notifMocks.requestPermissionsAsync.mockImplementation(async () => {
      callOrder.push('requestPermissions')
      return { status: 'granted' }
    })
    notifMocks.getDevicePushTokenAsync.mockImplementation(async () => {
      callOrder.push('getToken')
      return { type: 'fcm', data: 'fcm-token-123' }
    })
    notifMocks.scheduleNotificationAsync.mockResolvedValue('notif-id-1')
  })

  it('creates Android notification channel BEFORE requesting permissions or push token', async () => {
    const res = await initializeNotificationsAndPushToken()
    expect(callOrder).toEqual(['channel', 'getPermissions', 'requestPermissions', 'getToken'])
    expect(notifMocks.setNotificationChannelAsync).toHaveBeenCalledWith(
      EXITGUARDS_ALERT_CHANNEL_ID,
      expect.objectContaining({ name: 'ExitGuards Reserve Alerts', importance: 5 }),
    )
    expect(res.permission).toBe('granted')
    expect(res.pushToken).toBe('fcm-token-123')
  })

  it('handles denied permission gracefully without throwing or requesting push token', async () => {
    notifMocks.requestPermissionsAsync.mockResolvedValueOnce({ status: 'denied' })
    const res = await initializeNotificationsAndPushToken()
    expect(res.permission).toBe('denied')
    expect(res.pushToken).toBeNull()
    expect(notifMocks.getDevicePushTokenAsync).not.toHaveBeenCalled()
  })

  it('handles missing Google Play Services / FCM cleanly while keeping local alerts with demo context working', async () => {
    notifMocks.getDevicePushTokenAsync.mockRejectedValueOnce(new Error('SERVICE_NOT_AVAILABLE'))
    const res = await initializeNotificationsAndPushToken()
    expect(res.permission).toBe('granted')
    expect(res.pushToken).toBeNull()
    expect(res.statusMessage).toContain('Local alerts ready')

    const id = await scheduleLocalTestAlert({
      mint: VALID_MINT,
      symbol: 'Blep',
      isDemo: true,
      wallet: DEMO_WALLET,
    })
    expect(id).toBe('notif-id-1')
    expect(notifMocks.scheduleNotificationAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.objectContaining({
          data: expect.objectContaining({
            mint: VALID_MINT,
            url: `exitguards://holding/${VALID_MINT}?isDemo=1&wallet=${DEMO_WALLET}`,
            isDemo: '1',
            wallet: DEMO_WALLET,
            isTestAlert: 'true',
          }),
        }),
      }),
    )
  })

  it('extracts valid mint and demo context from notification data and deep-link URL', () => {
    expect(
      extractDeepLinkTargetFromData({
        mint: VALID_MINT,
        isDemo: '1',
        wallet: DEMO_WALLET,
      }),
    ).toEqual({
      mint: VALID_MINT,
      isDemo: true,
      wallet: DEMO_WALLET,
    })

    expect(
      extractDeepLinkMintFromData({
        url: `exitguards://holding/${VALID_MINT}`,
      }),
    ).toBe(VALID_MINT)

    expect(extractDeepLinkMintFromUrl(`exitguards://holding/${VALID_MINT}`)).toBe(VALID_MINT)
    expect(extractDeepLinkMintFromUrl('exitguards://holding/not-a-valid-mint')).toBeNull()
    expect(extractDeepLinkMintFromData({ mint: 'bad' })).toBeNull()
  })
})
