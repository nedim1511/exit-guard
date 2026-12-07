import { useQuery } from '@tanstack/react-query'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import React, { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Linking, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useExitGuards } from '@/components/exitguards-provider'
import { ApiError, verifySwapReceipt } from '@/lib/api'
import { formatExactRawTokenAmount, formatShortAddress, formatTokenAmount } from '@/lib/format'
import { getOutputMintDecimals, type OutputMintSymbol } from '@/lib/types'
import {
  AmbientGlow,
  GlowTone,
  NeuButton,
  NeuIcon,
  NeuProgressBar,
  NeuStateReveal,
  NeuSurface,
  triggerSuccessHaptic,
} from '@/theme/neu'
import { Palette, Radii, Spacing, TabularNums, Typography } from '@/theme/tokens'

const MAX_POLL_DURATION_MS = 75_000

/**
 * Circular status ring centerpiece inspired by modern fintech progress rings.
 */
function StatusRing({
  tone,
  icon,
  loading = false,
}: {
  tone: 'emerald' | 'warn' | 'danger'
  icon?: 'check' | 'alert' | 'close'
  loading?: boolean
}) {
  const palette =
    tone === 'warn'
      ? { ring: Palette.warning, bg: Palette.warningSubtle, glow: 'rgba(245, 184, 65, 0.28)' }
      : tone === 'danger'
        ? { ring: Palette.error, bg: Palette.errorSubtle, glow: 'rgba(244, 106, 120, 0.28)' }
        : { ring: Palette.accent, bg: Palette.accentSubtle, glow: 'rgba(94, 224, 141, 0.30)' }

  return (
    <View
      style={[
        styles.ringOuter,
        {
          borderColor: palette.ring,
          backgroundColor: palette.bg,
          boxShadow: [
            {
              offsetX: 0,
              offsetY: 0,
              blurRadius: 36,
              spreadDistance: -4,
              color: palette.glow,
            },
          ],
        },
      ]}
    >
      <View style={styles.ringInner}>
        {loading ? (
          <ActivityIndicator color={palette.ring} size="large" />
        ) : icon ? (
          <NeuIcon name={icon} color={palette.ring} size={36} />
        ) : null}
      </View>
    </View>
  )
}

export default function ReceiptScreen() {
  const params = useLocalSearchParams<{
    signature: string
    walletPubkey: string
    inputMint: string
    inputSymbol?: string
    outputMint?: string
    expectedOutUi?: string
    lastValidBlockHeight?: string
    txMessageHash?: string
  }>()
  const router = useRouter()
  const { apiBaseUrl } = useExitGuards()

  const signature = Array.isArray(params.signature) ? params.signature[0] : params.signature || ''
  const walletPubkey = Array.isArray(params.walletPubkey) ? params.walletPubkey[0] : params.walletPubkey || ''
  const inputMint = Array.isArray(params.inputMint) ? params.inputMint[0] : params.inputMint || ''
  const rawOut = String(params.outputMint || 'USDC').toUpperCase()
  const outputMint: OutputMintSymbol = rawOut === 'SOL' ? 'SOL' : rawOut === 'SKR' ? 'SKR' : 'USDC'
  const lastValidBlockHeight = params.lastValidBlockHeight ? Number(params.lastValidBlockHeight) : null
  const txMessageHash = Array.isArray(params.txMessageHash) ? params.txMessageHash[0] : params.txMessageHash || null

  const receiptIdentity = `${apiBaseUrl}:${signature}:${walletPubkey}:${inputMint}:${outputMint}:${lastValidBlockHeight ?? ''}:${txMessageHash ?? ''}`
  const [pollState, setPollState] = useState(() => ({
    identity: receiptIdentity,
    startedAt: Date.now(),
    nowMs: Date.now(),
  }))
  const celebratedIdentityRef = useRef<string | null>(null)

  const pollStartedAt = pollState.identity === receiptIdentity ? pollState.startedAt : pollState.nowMs
  const pollElapsedMs =
    pollState.identity === receiptIdentity ? Math.max(0, pollState.nowMs - pollState.startedAt) : 0
  const pollTimedOut = pollElapsedMs >= MAX_POLL_DURATION_MS

  const resetPollTimer = () => {
    const t = Date.now()
    setPollState({ identity: receiptIdentity, startedAt: t, nowMs: t })
  }

  const verifyQuery = useQuery({
    queryKey: [
      'verify-receipt',
      apiBaseUrl,
      signature,
      walletPubkey,
      inputMint,
      outputMint,
      lastValidBlockHeight ?? null,
      txMessageHash ?? null,
    ],
    enabled: Boolean(signature && walletPubkey && inputMint),
    queryFn: () =>
      verifySwapReceipt(apiBaseUrl, {
        signature,
        walletPubkey,
        inputMint,
        outputMint,
        lastValidBlockHeight:
          lastValidBlockHeight && Number.isFinite(lastValidBlockHeight) ? lastValidBlockHeight : null,
        txMessageHash,
      }),
    refetchInterval: (query) => {
      const status = query.state.data?.status
      if (status && status !== 'pending') return false
      if (Date.now() - pollStartedAt >= MAX_POLL_DURATION_MS) return false
      const err = query.state.error
      if (err instanceof ApiError && err.retryAfterMs) {
        return Math.max(4000, Math.min(30_000, err.retryAfterMs))
      }
      return 4000
    },
  })

  const data = verifyQuery.data

  useEffect(() => {
    if (data?.status && data.status !== 'pending') return
    const id = setInterval(() => {
      const t = Date.now()
      setPollState((prev) =>
        prev.identity === receiptIdentity
          ? { ...prev, nowMs: t }
          : { identity: receiptIdentity, startedAt: t, nowMs: t },
      )
    }, 2500)
    return () => clearInterval(id)
  }, [data?.status, receiptIdentity])

  useEffect(() => {
    if (data?.status === 'confirmed' && celebratedIdentityRef.current !== receiptIdentity) {
      celebratedIdentityRef.current = receiptIdentity
      triggerSuccessHaptic()
    }
  }, [data?.status, receiptIdentity])

  const timedOutPending = data?.status === 'pending' && pollTimedOut
  const pollProgress = Math.min(0.95, Math.max(0.12, pollElapsedMs / MAX_POLL_DURATION_MS))

  const glowTone: GlowTone =
    data?.status === 'failed' || (!verifyQuery.isLoading && !data)
      ? 'danger'
      : data?.status === 'expired' || data?.status === 'unverified' || timedOutPending
        ? 'warning'
        : 'emerald'

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom', 'left', 'right']}>
      <AmbientGlow tone={glowTone} />
      <Stack.Screen
        options={{
          title: data?.status === 'confirmed' ? 'Exit Confirmed' : 'Receipt',
        }}
      />

      <ScrollView style={styles.scroll} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {verifyQuery.isLoading || data?.status === 'pending' ? (
          <NeuStateReveal style={styles.stack}>
            <View style={styles.heroCenter}>
              <StatusRing
                tone={timedOutPending ? 'warn' : 'emerald'}
                icon={timedOutPending ? 'alert' : undefined}
                loading={!timedOutPending}
              />
              <Text style={[Typography.heading, styles.centerText]}>
                {timedOutPending ? 'Still confirming…' : 'Confirming on Solana'}
              </Text>
              <Text style={[Typography.body, styles.centerText]}>
                {timedOutPending
                  ? 'Network confirmation is taking longer than usual.'
                  : `Checking your ${outputMint} payout on-chain.`}
              </Text>
            </View>

            {!timedOutPending ? <NeuProgressBar progress={pollProgress} color={Palette.accent} height={5} /> : null}

            <NeuSurface depth="raised" radius={Radii.lg} style={styles.metaTileSingle}>
              <Text style={Typography.label}>Transaction</Text>
              <Text style={[Typography.subtitle, TabularNums]}>{formatShortAddress(signature, 10)}</Text>
            </NeuSurface>

            {timedOutPending ? (
              <View style={styles.actionStack}>
                <NeuButton
                  variant="secondary"
                  label="Check Again"
                  onPress={() => {
                    resetPollTimer()
                    void verifyQuery.refetch()
                  }}
                />
                <NeuButton
                  variant="ghost"
                  label="View on Solscan"
                  rightSlot={<NeuIcon name="external" color={Palette.textSecondary} size={14} />}
                  onPress={() => void Linking.openURL(`https://solscan.io/tx/${signature}`)}
                />
              </View>
            ) : null}
          </NeuStateReveal>
        ) : data?.status === 'expired' ? (
          <NeuStateReveal style={styles.stack}>
            <View style={styles.heroCenter}>
              <StatusRing tone="warn" icon="alert" />
              <Text style={[Typography.heading, styles.centerText]}>Transaction Expired</Text>
              <Text style={[Typography.body, styles.centerText]}>
                {data.reason || 'Transaction did not appear before blockhash expiry. Verify on Solscan before retrying.'}
              </Text>
            </View>
            <View style={styles.actionStack}>
              <NeuButton
                variant="secondary"
                label="Check Again"
                onPress={() => {
                  resetPollTimer()
                  void verifyQuery.refetch()
                }}
              />
              <NeuButton
                variant="ghost"
                label="View on Solscan"
                rightSlot={<NeuIcon name="external" color={Palette.textSecondary} size={14} />}
                onPress={() => void Linking.openURL(data.explorerUrl)}
              />
            </View>
          </NeuStateReveal>
        ) : data?.status === 'unverified' ? (
          <NeuStateReveal style={styles.stack}>
            <View style={styles.heroCenter}>
              <StatusRing tone="warn" icon="alert" />
              <Text style={[Typography.heading, styles.centerText]}>Could Not Verify</Text>
              <Text style={[Typography.body, styles.centerText]}>
                {data.reason || 'Balance change did not match the expected payout.'}
              </Text>
            </View>
            <NeuButton
              variant="secondary"
              label="View on Solscan"
              rightSlot={<NeuIcon name="external" color={Palette.textPrimary} size={14} />}
              onPress={() => void Linking.openURL(data.explorerUrl)}
            />
          </NeuStateReveal>
        ) : data?.status === 'failed' ? (
          <NeuStateReveal style={styles.stack}>
            <View style={styles.heroCenter}>
              <StatusRing tone="danger" icon="close" />
              <Text style={[Typography.heading, styles.centerText]}>Transaction Failed</Text>
              <Text style={[Typography.body, styles.centerText]}>
                {typeof data.err === 'string' ? data.err : JSON.stringify(data.err ?? 'Execution failed')}
              </Text>
            </View>
            <NeuButton
              variant="secondary"
              label="View on Solscan"
              rightSlot={<NeuIcon name="external" color={Palette.textPrimary} size={14} />}
              onPress={() => void Linking.openURL(data.explorerUrl)}
            />
          </NeuStateReveal>
        ) : data?.status === 'confirmed' ? (
          <NeuStateReveal style={styles.stack}>
            <View style={styles.heroCenter}>
              <StatusRing tone="emerald" icon="check" />
              <Text style={[Typography.bodyStrong, { color: Palette.accent }]}>Received</Text>
              <Text style={[Typography.hero, TabularNums, styles.centerText]} adjustsFontSizeToFit numberOfLines={1}>
                {formatExactRawTokenAmount(
                  data.creditedRaw,
                  data.outputDecimals ?? getOutputMintDecimals(data.outputSymbol),
                  data.outputSymbol,
                )}
              </Text>
              {params.expectedOutUi ? (
                <Text style={[Typography.label, TabularNums, styles.centerText]}>
                  Estimated {formatTokenAmount(Number(params.expectedOutUi), data.outputSymbol)}
                </Text>
              ) : null}
            </View>

            <View style={styles.statGrid}>
              <NeuSurface depth="raised" radius={Radii.lg} style={styles.statTile}>
                <Text style={[Typography.subtitle, TabularNums]}>{data.slot ?? '—'}</Text>
                <Text style={Typography.label}>Solana slot</Text>
              </NeuSurface>
              <NeuSurface depth="raised" radius={Radii.lg} style={styles.statTile}>
                <Text style={[Typography.subtitle, TabularNums]} numberOfLines={1}>
                  {formatShortAddress(data.signature, 6)}
                </Text>
                <Text style={Typography.label}>Transaction</Text>
              </NeuSurface>
            </View>

            <NeuButton
              variant="secondary"
              label="View on Solscan"
              rightSlot={<NeuIcon name="external" color={Palette.textPrimary} size={14} />}
              onPress={() => void Linking.openURL(data.explorerUrl)}
            />
          </NeuStateReveal>
        ) : (
          <NeuStateReveal style={styles.stack}>
            <View style={styles.heroCenter}>
              <StatusRing tone="danger" icon="close" />
              <Text style={[Typography.heading, styles.centerText]}>Verification Error</Text>
              <Text style={[Typography.body, styles.centerText]}>
                {verifyQuery.error instanceof Error
                  ? verifyQuery.error.message
                  : 'Could not reach Solana verification service.'}
              </Text>
            </View>
            {signature ? (
              <NeuSurface depth="raised" radius={Radii.lg} style={styles.metaTileSingle}>
                <Text style={Typography.label}>Transaction</Text>
                <Text style={[Typography.subtitle, TabularNums]}>{formatShortAddress(signature, 10)}</Text>
              </NeuSurface>
            ) : null}
            <View style={styles.actionStack}>
              <NeuButton variant="secondary" label="Retry" onPress={() => void verifyQuery.refetch()} />
              {signature ? (
                <NeuButton
                  variant="ghost"
                  label="View on Solscan"
                  rightSlot={<NeuIcon name="external" color={Palette.textSecondary} size={14} />}
                  onPress={() => void Linking.openURL(`https://solscan.io/tx/${signature}`)}
                />
              ) : null}
            </View>
          </NeuStateReveal>
        )}
      </ScrollView>

      <View style={styles.stickyFooter}>
        <NeuButton variant="primary" label="Back to Holdings" onPress={() => router.replace('/')} />
      </View>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: Palette.surface,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: Spacing.screen,
    paddingTop: Spacing.xl,
    paddingBottom: Spacing.xl,
  },
  stack: {
    gap: Spacing.lg,
  },
  heroCenter: {
    alignItems: 'center',
    gap: Spacing.sm,
  },
  ringOuter: {
    width: 124,
    height: 124,
    borderRadius: 62,
    borderWidth: 4,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.sm,
  },
  ringInner: {
    width: 102,
    height: 102,
    borderRadius: 51,
    backgroundColor: Palette.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerText: {
    textAlign: 'center',
  },
  statGrid: {
    flexDirection: 'row',
    gap: Spacing.md,
  },
  statTile: {
    flex: 1,
    padding: Spacing.base,
    gap: 4,
  },
  metaTileSingle: {
    padding: Spacing.base,
    gap: 4,
    alignItems: 'center',
  },
  actionStack: {
    gap: Spacing.sm,
  },
  stickyFooter: {
    paddingHorizontal: Spacing.screen,
    paddingTop: Spacing.md,
    paddingBottom: Spacing.base,
    backgroundColor: Palette.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Palette.hairline,
  },
})
