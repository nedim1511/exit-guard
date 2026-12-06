import { useQuery } from '@tanstack/react-query'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import React, { useEffect, useRef, useState } from 'react'
import { Linking, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useExitGuards } from '@/components/exitguards-provider'
import { verifySwapReceipt } from '@/lib/api'
import { formatExactRawTokenAmount, formatShortAddress, formatTokenAmount } from '@/lib/format'
import type { OutputMintSymbol } from '@/lib/types'
import { NeuButton, NeuIcon, NeuProgressBar, NeuStateReveal, NeuSurface, triggerSuccessHaptic } from '@/theme/neu'
import { Palette, Spacing, TabularNums, Typography } from '@/theme/tokens'

const MAX_POLL_DURATION_MS = 75_000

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
  const outputMint: OutputMintSymbol = String(params.outputMint || 'USDC').toUpperCase() === 'SKR' ? 'SKR' : 'USDC'
  const lastValidBlockHeight = params.lastValidBlockHeight ? Number(params.lastValidBlockHeight) : null
  const txMessageHash = Array.isArray(params.txMessageHash) ? params.txMessageHash[0] : params.txMessageHash || null

  const [pollStartedAt, setPollStartedAt] = useState(() => Date.now())
  const [nowMs, setNowMs] = useState(() => Date.now())
  const celebratedRef = useRef(false)

  const pollElapsedMs = Math.max(0, nowMs - pollStartedAt)
  const pollTimedOut = pollElapsedMs >= MAX_POLL_DURATION_MS

  const verifyQuery = useQuery({
    queryKey: ['verify-receipt', apiBaseUrl, signature, walletPubkey, inputMint, outputMint],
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
      return 2500
    },
  })

  const data = verifyQuery.data

  useEffect(() => {
    if (data?.status && data.status !== 'pending') return
    const id = setInterval(() => setNowMs(Date.now()), 2500)
    return () => clearInterval(id)
  }, [data?.status])

  useEffect(() => {
    if (data?.status === 'confirmed' && !celebratedRef.current) {
      celebratedRef.current = true
      triggerSuccessHaptic()
    }
  }, [data?.status])

  const timedOutPending = data?.status === 'pending' && pollTimedOut
  const pollProgress = Math.min(0.95, Math.max(0.12, pollElapsedMs / MAX_POLL_DURATION_MS))

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom', 'left', 'right']}>
      <Stack.Screen
        options={{
          title: data?.status === 'confirmed' ? 'Verified Exit Receipt' : 'Exit Receipt',
        }}
      />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {verifyQuery.isLoading || data?.status === 'pending' ? (
          <NeuStateReveal>
            <NeuSurface depth="raised" style={styles.card}>
              <View style={styles.statusHeader}>
                <NeuIcon name="dot" color={timedOutPending ? Palette.warning : Palette.accent} size={13} />
                <Text
                  style={[
                    Typography.caption,
                    {
                      color: timedOutPending ? Palette.warning : Palette.accent,
                    },
                  ]}
                >
                  {timedOutPending ? 'Confirmation Delayed' : 'Verifying On-Chain'}
                </Text>
              </View>

              <Text style={Typography.title}>
                {timedOutPending ? 'Still Waiting for On-Chain Confirmation' : 'Confirming On-Chain Settlement...'}
              </Text>

              {!timedOutPending ? <NeuProgressBar progress={pollProgress} color={Palette.accent} /> : null}

              <Text style={Typography.body}>
                ExitGuards only reports success after verifying confirmed Solana RPC status and recipient {outputMint}{' '}
                post-balance delta.
              </Text>

              <View style={styles.hairlineDivider} />

              <View style={styles.metaRow}>
                <Text style={Typography.caption}>Signature</Text>
                <Text style={[Typography.caption, TabularNums, { color: Palette.textPrimary }]}>
                  {formatShortAddress(signature, 10)}
                </Text>
              </View>

              {timedOutPending ? (
                <View style={styles.actionStack}>
                  <NeuButton
                    variant="secondary"
                    label="Check Again"
                    onPress={() => {
                      const t = Date.now()
                      setPollStartedAt(t)
                      setNowMs(t)
                      void verifyQuery.refetch()
                    }}
                  />
                  <NeuButton
                    variant="ghost"
                    label="Inspect on Solscan"
                    rightSlot={<NeuIcon name="external" color={Palette.textSecondary} size={12} />}
                    onPress={() => void Linking.openURL(`https://solscan.io/tx/${signature}`)}
                  />
                </View>
              ) : null}
            </NeuSurface>
          </NeuStateReveal>
        ) : data?.status === 'expired' ? (
          <NeuStateReveal>
            <NeuSurface depth="raised" style={styles.card}>
              <View style={styles.statusHeader}>
                <NeuIcon name="dot" color={Palette.warning} size={13} />
                <Text style={[Typography.caption, { color: Palette.warning }]}>Expired</Text>
              </View>
              <Text style={Typography.title}>Transaction Expired Without Landing</Text>
              <Text style={Typography.body}>
                {data.reason || 'Blockhash expired before confirmation. Safe to return and request a fresh quote.'}
              </Text>
              <NeuButton
                variant="secondary"
                label="Check Signature on Solscan"
                rightSlot={<NeuIcon name="external" color={Palette.textPrimary} size={12} />}
                onPress={() => void Linking.openURL(data.explorerUrl)}
              />
            </NeuSurface>
          </NeuStateReveal>
        ) : data?.status === 'unverified' ? (
          <NeuStateReveal>
            <NeuSurface depth="raised" style={styles.card}>
              <View style={styles.statusHeader}>
                <NeuIcon name="dot" color={Palette.warning} size={13} />
                <Text style={[Typography.caption, { color: Palette.warning }]}>Unverified Delta</Text>
              </View>
              <Text style={Typography.title}>Receipt Could Not Be Verified</Text>
              <Text style={Typography.body}>
                {data.reason || 'Confirmed transaction did not match expected wallet exit balance deltas.'}
              </Text>
              <NeuButton
                variant="secondary"
                label="Inspect Transaction on Solscan"
                rightSlot={<NeuIcon name="external" color={Palette.textPrimary} size={12} />}
                onPress={() => void Linking.openURL(data.explorerUrl)}
              />
            </NeuSurface>
          </NeuStateReveal>
        ) : data?.status === 'failed' ? (
          <NeuStateReveal>
            <NeuSurface depth="raised" style={styles.card}>
              <View style={styles.statusHeader}>
                <NeuIcon name="dot" color={Palette.error} size={13} />
                <Text style={[Typography.caption, { color: Palette.error }]}>Failed On-Chain</Text>
              </View>
              <Text style={Typography.title}>Transaction Failed On-Chain</Text>
              <Text style={Typography.body}>{JSON.stringify(data.err ?? 'Execution failed')}</Text>
              <NeuButton
                variant="secondary"
                label="Inspect on Solscan"
                rightSlot={<NeuIcon name="external" color={Palette.textPrimary} size={12} />}
                onPress={() => void Linking.openURL(data.explorerUrl)}
              />
            </NeuSurface>
          </NeuStateReveal>
        ) : data?.status === 'confirmed' ? (
          <NeuStateReveal>
            <NeuSurface depth="raised" style={styles.card}>
              <View style={styles.statusHeader}>
                <NeuIcon name="check" color={Palette.success} size={13} />
                <Text style={[Typography.caption, { color: Palette.success }]}>On-Chain Balance Delta Verified</Text>
              </View>

              <View style={styles.heroAmountBlock}>
                <Text style={Typography.caption}>Actual Credited {data.outputSymbol}</Text>
                <Text style={[Typography.display, TabularNums]}>
                  {formatExactRawTokenAmount(data.creditedRaw, data.outputDecimals ?? 6, data.outputSymbol)}
                </Text>
                {params.expectedOutUi ? (
                  <Text style={[Typography.body, TabularNums]}>
                    Quoted estimate was {formatTokenAmount(Number(params.expectedOutUi), data.outputSymbol)}.
                  </Text>
                ) : null}
              </View>

              <View style={styles.hairlineDivider} />

              <View style={styles.metaList}>
                <View style={styles.metaRow}>
                  <Text style={Typography.caption}>Slot</Text>
                  <Text style={[Typography.bodyStrong, TabularNums, { color: Palette.textPrimary }]}>
                    {data.slot ?? '—'}
                  </Text>
                </View>
                <View style={styles.metaRow}>
                  <Text style={Typography.caption}>Signature</Text>
                  <Text style={[Typography.bodyStrong, TabularNums, { color: Palette.textPrimary }]}>
                    {formatShortAddress(data.signature, 8)}
                  </Text>
                </View>
              </View>

              <NeuButton
                variant="secondary"
                label="View Verified Tx on Solscan"
                rightSlot={<NeuIcon name="external" color={Palette.textPrimary} size={12} />}
                onPress={() => void Linking.openURL(data.explorerUrl)}
              />
            </NeuSurface>
          </NeuStateReveal>
        ) : (
          <NeuStateReveal>
            <NeuSurface depth="raised" style={styles.card}>
              <View style={styles.statusHeader}>
                <NeuIcon name="dot" color={Palette.error} size={13} />
                <Text style={[Typography.caption, { color: Palette.error }]}>Verification Error</Text>
              </View>
              <Text style={Typography.title}>Unable to verify transaction</Text>
              <Text style={Typography.body}>
                {verifyQuery.error instanceof Error
                  ? verifyQuery.error.message
                  : 'Unable to reach Solana RPC verification endpoint.'}
              </Text>
              {signature ? (
                <>
                  <View style={styles.hairlineDivider} />
                  <View style={styles.metaRow}>
                    <Text style={Typography.caption}>Signature</Text>
                    <Text style={[Typography.caption, TabularNums, { color: Palette.textPrimary }]}>
                      {formatShortAddress(signature, 10)}
                    </Text>
                  </View>
                </>
              ) : null}
              <View style={styles.actionStack}>
                <NeuButton variant="secondary" label="Retry Verification" onPress={() => void verifyQuery.refetch()} />
                {signature ? (
                  <NeuButton
                    variant="ghost"
                    label="Inspect on Solscan"
                    rightSlot={<NeuIcon name="external" color={Palette.textSecondary} size={12} />}
                    onPress={() => void Linking.openURL(`https://solscan.io/tx/${signature}`)}
                  />
                ) : null}
              </View>
            </NeuSurface>
          </NeuStateReveal>
        )}

        <NeuButton variant="primary" label="Back to Holdings" onPress={() => router.replace('/')} />
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: Palette.surface,
  },
  content: {
    paddingHorizontal: Spacing.screen,
    paddingTop: Spacing.base,
    paddingBottom: Spacing.xl,
    gap: Spacing.lg,
  },
  card: {
    padding: Spacing.screen,
    gap: Spacing.base,
  },
  statusHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  heroAmountBlock: {
    gap: Spacing.xs,
  },
  hairlineDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: Palette.hairline,
  },
  metaList: {
    gap: Spacing.md,
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: Spacing.md,
  },
  actionStack: {
    gap: Spacing.sm,
    paddingTop: Spacing.xs,
  },
})
