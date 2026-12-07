import * as Notifications from 'expo-notifications'
import { Stack, useRootNavigationState, useRouter } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import React, { useCallback, useEffect, useRef } from 'react'
import { Linking } from 'react-native'
import 'react-native-reanimated'
import { AppProviders } from '@/components/app-providers'
import { useExitGuards } from '@/components/exitguards-provider'
import {
  configureForegroundNotifications,
  type DeepLinkTarget,
  extractDeepLinkMintFromUrl,
  extractDeepLinkTargetFromData,
} from '@/lib/notifications'
import { Palette } from '@/theme/tokens'

configureForegroundNotifications()

function isRecognizedExplicitDeepLink(url: string | null | undefined): boolean {
  if (!url) return false
  if (extractDeepLinkMintFromUrl(url)) return true
  return /^exitguards:\/\/(holding|receipt)\//i.test(url.trim())
}

export function NotificationDeepLinkListener() {
  const router = useRouter()
  const rootNavState = useRootNavigationState()
  const { isHydrating, onboardingCompleted } = useExitGuards()
  const handledIds = useRef(new Set<string>())
  const pendingTargetRef = useRef<DeepLinkTarget | null>(null)
  const canNavigateRef = useRef(true)

  const canNavigate = isHydrating !== true && onboardingCompleted !== false

  const navigateToTarget = useCallback(
    (target: DeepLinkTarget) => {
      router.push({
        pathname: '/holding/[mint]',
        params: {
          mint: target.mint,
          ...(target.isDemo ? { isDemo: '1' } : {}),
          ...(target.wallet ? { wallet: target.wallet } : {}),
        },
      })
    },
    [router],
  )

  useEffect(() => {
    canNavigateRef.current = canNavigate
    if (!rootNavState?.key || !canNavigate || !pendingTargetRef.current) return
    const target = pendingTargetRef.current
    pendingTargetRef.current = null
    navigateToTarget(target)
  }, [canNavigate, navigateToTarget, rootNavState?.key])

  useEffect(() => {
    if (!rootNavState?.key) return
    let cancelled = false

    const handleResponse = (response: Notifications.NotificationResponse | null) => {
      if (!response || cancelled) return
      const id = response.notification.request.identifier
      if (handledIds.current.has(id)) return

      const data = response.notification.request.content.data as Record<string, unknown> | undefined
      const target = extractDeepLinkTargetFromData(data)
      if (!target) return

      handledIds.current.add(id)
      // Clear retained native last-response so remounts never re-open a consumed alert
      try {
        const clearFn = Notifications.clearLastNotificationResponseAsync
        if (typeof clearFn === 'function') {
          void Promise.resolve(clearFn()).catch(() => {})
        }
      } catch {
        // Optional native helper unavailable in older mocks/platforms
      }

      if (canNavigateRef.current) {
        navigateToTarget(target)
      } else {
        pendingTargetRef.current = target
      }
    }

    // Give any recognized explicit URI launch precedence over an older cached notification response.
    void (async () => {
      const initialUrl = await Linking.getInitialURL().catch(() => null)
      if (cancelled || isRecognizedExplicitDeepLink(initialUrl)) {
        return
      }
      const lastResponse = await Notifications.getLastNotificationResponseAsync()
      if (!cancelled) {
        handleResponse(lastResponse)
      }
    })()

    // Foreground or background notification tap
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      handleResponse(response)
    })

    return () => {
      cancelled = true
      sub.remove()
    }
  }, [navigateToTarget, rootNavState?.key])

  return null
}

export default function RootLayout() {
  useEffect(() => {
    void import('expo-system-ui').then((SystemUI) => SystemUI.setBackgroundColorAsync(Palette.surface)).catch(() => {})
  }, [])

  return (
    <AppProviders>
      <NotificationDeepLinkListener />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: Palette.surface },
          headerShadowVisible: false,
          headerTintColor: Palette.textPrimary,
          headerTitleStyle: {
            fontSize: 18,
            fontWeight: '700',
            color: Palette.textPrimary,
          },
          contentStyle: { backgroundColor: Palette.surface },
          animation: 'slide_from_right',
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="holding/[mint]" options={{ title: 'Exit Quote', headerBackTitle: 'Back' }} />
        <Stack.Screen name="receipt/[signature]" options={{ title: 'Receipt', headerBackTitle: 'Back' }} />
      </Stack>
      <StatusBar style="light" />
    </AppProviders>
  )
}
