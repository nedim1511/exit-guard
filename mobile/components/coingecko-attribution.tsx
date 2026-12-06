import React from 'react'
import { Linking, Pressable, StyleSheet, Text } from 'react-native'
import { NeuIcon, triggerLightHaptic } from '@/theme/neu'
import { Palette, Spacing, TouchTarget, Typography } from '@/theme/tokens'

export function CoinGeckoAttribution({ compact = false }: { compact?: boolean }) {
  return (
    <Pressable
      onPress={() => {
        triggerLightHaptic()
        void Linking.openURL('https://www.coingecko.com')
      }}
      style={({ pressed }) => [styles.container, compact && styles.compact, pressed && styles.pressed]}
      accessibilityRole="link"
    >
      <Text style={[Typography.caption, styles.text]}>
        Market &amp; pool data provided by <Text style={styles.brand}>CoinGecko</Text>
      </Text>
      <NeuIcon name="external" color={Palette.textMuted} size={11} />
    </Pressable>
  )
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.xs,
    minHeight: TouchTarget.minHeight,
    paddingHorizontal: Spacing.md,
  },
  compact: {
    minHeight: TouchTarget.minHeight,
  },
  pressed: {
    opacity: 0.7,
  },
  text: {
    color: Palette.textMuted,
  },
  brand: {
    color: Palette.textSecondary,
    fontWeight: '600',
  },
})
