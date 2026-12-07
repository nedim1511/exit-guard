import AsyncStorage from '@react-native-async-storage/async-storage'
import { act, render, waitFor } from '@testing-library/react-native'
import * as Notifications from 'expo-notifications'
import React, { useEffect } from 'react'
import { AppState, Text } from 'react-native'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ExitGuardsProvider, useExitGuards } from '@/components/exitguards-provider'
import { ApiError } from '@/lib/api'
import { TEST_ADDRESS } from '@/test/test-utils'

const storageMap = vi.hoisted(() => new Map<string, string>())

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (key: string) => storageMap.get(key) ?? null),
    setItem: vi.fn(async (key: string, val: string) => {
      storageMap.set(key, val)
    }),
    removeItem: vi.fn(async (key: string) => {
      storageMap.delete(key)
    }),
  },
}))

const tokenListeners = vi.hoisted(() => [] as ((event: { data: string }) => void)[])
const removeSpies = vi.hoisted(() => [] as ReturnType<typeof vi.fn>[])

vi.mock('expo-notifications', () => ({
  addPushTokenListener: vi.fn((cb: (event: { data: string }) => void) => {
    tokenListeners.push(cb)
    const remove = vi.fn(() => {
      const idx = tokenListeners.indexOf(cb)
      if (idx >= 0) tokenListeners.splice(idx, 1)
    })
    removeSpies.push(remove)
    return { remove }
  }),
}))

const notifLibMock = vi.hoisted(() => ({
  checkExistingNotificationSetup: vi.fn(),
  initializeNotificationsAndPushToken: vi.fn(),
  scheduleLocalTestAlert: vi.fn(),
}))

vi.mock('@/lib/notifications', () => ({
  checkExistingNotificationSetup: notifLibMock.checkExistingNotificationSetup,
  initializeNotificationsAndPushToken: notifLibMock.initializeNotificationsAndPushToken,
  scheduleLocalTestAlert: notifLibMock.scheduleLocalTestAlert,
}))

const walletMock = vi.hoisted(() => ({
  current: {
    account: { address: '95ddWCEqs7bX1vAPFXgAxNKmYkCvpQFiurCk4KWg2AST', label: 'Test' },
    isRestoring: false,
    signMessages: vi.fn(async () => new Uint8Array(64)),
  },
}))

vi.mock('@/components/seeker-wallet-provider', () => ({
  useSeekerWallet: () => walletMock.current,
}))

const apiMocks = vi.hoisted(() => ({
  requestAuthChallenge: vi.fn(),
  verifyAuthSession: vi.fn(),
  syncSessionPushToken: vi.fn(),
  sendRemoteTestPush: vi.fn(),
}))

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return {
    ...actual,
    requestAuthChallenge: apiMocks.requestAuthChallenge,
    verifyAuthSession: apiMocks.verifyAuthSession,
    syncSessionPushToken: apiMocks.syncSessionPushToken,
    sendRemoteTestPush: apiMocks.sendRemoteTestPush,
  }
})

function deferred<T>() {
  let resolve!: (val: T) => void
  let reject!: (err: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function Probe({ onContext }: { onContext: (ctx: ReturnType<typeof useExitGuards>) => void }) {
  const ctx = useExitGuards()
  useEffect(() => {
    onContext(ctx)
  }, [ctx, onContext])
  return (
    <Text testID="probe">
      {`${ctx.isSessionVerified ? 'verified' : 'unverified'}|${ctx.pushToken ?? 'none'}|${ctx.notificationPermission}`}
    </Text>
  )
}

describe('ExitGuardsProvider push-token lifecycle', () => {
  let latestCtx!: ReturnType<typeof useExitGuards>
  const captureCtx = (ctx: ReturnType<typeof useExitGuards>) => {
    latestCtx = ctx
  }

  beforeEach(() => {
    vi.clearAllMocks()
    storageMap.clear()
    tokenListeners.length = 0
    removeSpies.length = 0
    walletMock.current.account = { address: TEST_ADDRESS, label: 'Test' }
    walletMock.current.isRestoring = false
  })

  it('registers a single push-token listener, cleans up on unmount, and serializes rapid rotations', async () => {
    storageMap.set(
      'exitguards.session',
      JSON.stringify({
        apiBaseUrl: 'http://10.0.2.2:3101',
        walletPubkey: TEST_ADDRESS,
        sessionToken: 'sess-serial-1',
        verifiedAt: '2026-12-07T00:00:00Z',
      }),
    )

    const initDef = deferred<{ permission: 'granted'; pushToken: string; statusMessage: string }>()
    notifLibMock.checkExistingNotificationSetup.mockReturnValueOnce(initDef.promise)

    const sync1 = deferred<{ ok: boolean; pushRegistered: boolean }>()
    const sync3 = deferred<{ ok: boolean; pushRegistered: boolean }>()
    apiMocks.syncSessionPushToken.mockReturnValueOnce(sync1.promise).mockReturnValueOnce(sync3.promise)

    const view = await render(
      <ExitGuardsProvider>
        <Probe onContext={captureCtx} />
      </ExitGuardsProvider>,
    )

    expect(Notifications.addPushTokenListener).toHaveBeenCalledTimes(1)

    // Listener emits tok-1 while initialization is still pending -> init resolving with tok-stale MUST NOT overwrite tok-1
    await act(async () => {
      tokenListeners[0]({ data: 'fcm-token-1-aaaaaaaa' })
    })
    await waitFor(() => {
      expect(apiMocks.syncSessionPushToken).toHaveBeenCalledTimes(1)
    })
    expect(apiMocks.syncSessionPushToken).toHaveBeenNthCalledWith(1, 'http://10.0.2.2:3101', {
      sessionToken: 'sess-serial-1',
      pushToken: 'fcm-token-1-aaaaaaaa',
    })

    await act(async () => {
      initDef.resolve({
        permission: 'granted',
        pushToken: 'fcm-token-stale-0000',
        statusMessage: 'Notifications granted & FCM device token ready.',
      })
    })
    expect(latestCtx.pushToken).toBe('fcm-token-1-aaaaaaaa')

    // Rapid rotations tok-2 -> tok-3 while tok-1 is still in flight MUST NOT overlap, and MUST flush tok-3 after tok-1
    await act(async () => {
      tokenListeners[0]({ data: 'fcm-token-2-bbbbbbbb' })
      tokenListeners[0]({ data: 'fcm-token-3-cccccccc' })
    })
    expect(apiMocks.syncSessionPushToken).toHaveBeenCalledTimes(1)

    await act(async () => {
      sync1.resolve({ ok: true, pushRegistered: true })
    })
    await waitFor(() => {
      expect(apiMocks.syncSessionPushToken).toHaveBeenCalledTimes(2)
    })
    expect(apiMocks.syncSessionPushToken).toHaveBeenNthCalledWith(2, 'http://10.0.2.2:3101', {
      sessionToken: 'sess-serial-1',
      pushToken: 'fcm-token-3-cccccccc',
    })

    await act(async () => {
      sync3.resolve({ ok: true, pushRegistered: true })
    })

    await view.unmount()
    expect(removeSpies[0]).toHaveBeenCalledOnce()
  })

  it('retries the same token after an offline failure when app returns to foreground', async () => {
    storageMap.set(
      'exitguards.session',
      JSON.stringify({
        apiBaseUrl: 'http://10.0.2.2:3101',
        walletPubkey: TEST_ADDRESS,
        sessionToken: 'sess-offline-1',
        verifiedAt: '2026-12-07T00:00:00Z',
      }),
    )

    let appStateCb: ((state: string) => void) | null = null
    const appStateSpy = vi.spyOn(AppState, 'addEventListener').mockImplementation(((_event, cb) => {
      appStateCb = cb as (state: string) => void
      return { remove: vi.fn() }
    }) as typeof AppState.addEventListener)

    notifLibMock.checkExistingNotificationSetup.mockResolvedValueOnce({
      permission: 'granted',
      pushToken: 'fcm-token-retry-1111',
      statusMessage: 'Notifications granted & FCM device token ready.',
    })
    apiMocks.syncSessionPushToken
      .mockRejectedValueOnce(new ApiError('Network error', 0, 'NETWORK_ERROR'))
      .mockResolvedValueOnce({ ok: true, pushRegistered: true })

    await render(
      <ExitGuardsProvider>
        <Probe onContext={captureCtx} />
      </ExitGuardsProvider>,
    )

    await waitFor(() => {
      expect(apiMocks.syncSessionPushToken).toHaveBeenCalledTimes(1)
    })
    // Transient failure must NOT clear the session
    expect(latestCtx.isSessionVerified).toBe(true)

    await act(async () => {
      appStateCb?.('active')
    })

    await waitFor(() => {
      expect(apiMocks.syncSessionPushToken).toHaveBeenCalledTimes(2)
    })
    expect(latestCtx.isSessionVerified).toBe(true)

    appStateSpy.mockRestore()
  })

  it('clears the persisted session on a 401 and guards against a stale 401 clearing a newer sign-in', async () => {
    storageMap.set(
      'exitguards.session',
      JSON.stringify({
        apiBaseUrl: 'http://10.0.2.2:3101',
        walletPubkey: TEST_ADDRESS,
        sessionToken: 'sess-expired-1',
        verifiedAt: '2026-12-07T00:00:00Z',
      }),
    )

    notifLibMock.checkExistingNotificationSetup.mockResolvedValueOnce({
      permission: 'granted',
      pushToken: 'fcm-token-auth-11111',
      statusMessage: 'Notifications granted & FCM device token ready.',
    })

    const firstSync = deferred<{ ok: boolean; pushRegistered: boolean }>()
    apiMocks.syncSessionPushToken.mockReturnValueOnce(firstSync.promise)

    await render(
      <ExitGuardsProvider>
        <Probe onContext={captureCtx} />
      </ExitGuardsProvider>,
    )

    await waitFor(() => {
      expect(apiMocks.syncSessionPushToken).toHaveBeenCalledTimes(1)
    })

    // User signs a NEW session while the old session's sync is still in flight
    apiMocks.requestAuthChallenge.mockResolvedValueOnce({
      walletPubkey: TEST_ADDRESS,
      nonce: 'nonce-new-1234',
      message: 'ExitGuards Session Verification',
      expiresAt: '2026-12-07T01:00:00Z',
    })
    apiMocks.verifyAuthSession.mockResolvedValueOnce({
      ok: true,
      sessionToken: 'sess-brand-new-2',
      walletPubkey: TEST_ADDRESS,
      verifiedAt: '2026-12-07T00:05:00Z',
      pushRegistered: true,
    })

    await act(async () => {
      await latestCtx.signSession()
    })
    expect(latestCtx.sessionToken).toBe('sess-brand-new-2')

    // Now the stale first sync fails with 401 -> MUST NOT clear sess-brand-new-2!
    await act(async () => {
      firstSync.reject(new ApiError('Session not found or expired', 401, 'SESSION_REQUIRED'))
    })
    expect(latestCtx.isSessionVerified).toBe(true)
    expect(latestCtx.sessionToken).toBe('sess-brand-new-2')
    expect(AsyncStorage.removeItem).not.toHaveBeenCalledWith('exitguards.session')

    // Now rotate token on the active session and have THAT return 401 -> MUST clear the active session!
    apiMocks.syncSessionPushToken.mockRejectedValueOnce(
      new ApiError('Session not found or expired', 401, 'SESSION_REQUIRED'),
    )
    await act(async () => {
      tokenListeners[0]({ data: 'fcm-token-auth-22222' })
    })

    await waitFor(() => {
      expect(latestCtx.isSessionVerified).toBe(false)
    })
    expect(AsyncStorage.removeItem).toHaveBeenCalledWith('exitguards.session')
  })
})
