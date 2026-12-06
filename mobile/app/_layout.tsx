import * as Notifications from 'expo-notifications'
import { Stack, useRootNavigationState, useRouter } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import React, { useEffect, useRef } from 'react'
import { Linking } from 'react-native'
import 'react-native-reanimated'
import { AppProviders } from '@/components/app-providers'
import {
  configureForegroundNotifications,
  extractDeepLinkMintFromUrl,
  extractDeepLinkTargetFromData,
} from '@/lib/notifications'
import { Palette } from '@/theme/tokens'

configureForegroundNotifications()

export function NotificationDeepLinkListener() {
  const router = useRouter()
  const rootNavState = useRootNavigationState()
  const handledIds = useRef(new Set<string>())

  useEffect(() => {
    if (!rootNavState?.key) return

    const handleResponse = (response: Notifications.NotificationResponse | null) => {
      if (!response) return
      const id = response.notification.request.identifier
      if (handledIds.current.has(id)) return

      const data = response.notification.request.content.data as Record<string, unknown> | undefined
      const target = extractDeepLinkTargetFromData(data)
      if (!target) return

      handledIds.current.add(id)
      router.push({
        pathname: '/holding/[mint]',
        params: {
          mint: target.mint,
          ...(target.isDemo ? { isDemo: '1' } : {}),
          ...(target.wallet ? { wallet: target.wallet } : {}),
        },
      })
    }

    // Give an explicit URI launch precedence over an older cached notification response.
    void (async () => {
      const initialUrl = await Linking.getInitialURL().catch(() => null)
      if (extractDeepLinkMintFromUrl(initialUrl)) {
        return
      }
      const lastResponse = await Notifications.getLastNotificationResponseAsync()
      handleResponse(lastResponse)
    })()

    // Foreground or background notification tap
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      handleResponse(response)
    })

    return () => {
      sub.remove()
    }
  }, [rootNavState?.key, router])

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
            fontSize: 17,
            fontWeight: '600',
            color: Palette.textPrimary,
          },
          contentStyle: { backgroundColor: Palette.surface },
          animation: 'slide_from_right',
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="holding/[mint]" options={{ title: 'Exit Truth', headerBackTitle: 'Back' }} />
        <Stack.Screen name="receipt/[signature]" options={{ title: 'Exit Receipt', headerBackTitle: 'Back' }} />
      </Stack>
      <StatusBar style="light" />
    </AppProviders>
  )
}
