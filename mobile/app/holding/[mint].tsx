import { SeekerConnectError } from '@solana-mobile/seeker-connect-react-native'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { toUint8Array } from 'js-base64'
import React, { useEffect, useRef, useState } from 'react'
import { Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { CoinGeckoAttribution } from '@/components/coingecko-attribution'
import { useExitGuards } from '@/components/exitguards-provider'
import { useSeekerWallet } from '@/components/seeker-wallet-provider'
import { ApiError, buildSwapTx, fetchHoldingDetail, registerWatch, removeWatch } from '@/lib/api'
import {
  describeExitGap,
  formatExactRawTokenAmount,
  formatShortAddress,
  formatTimestamp,
  formatTokenAmount,
  formatUsd,
} from '@/lib/format'
import type { OutputMintSymbol } from '@/lib/types'
import {
  NeuBanner,
  NeuButton,
  NeuDisclosure,
  NeuIcon,
  NeuProgressBar,
  NeuSegmentedControl,
  NeuSkeleton,
  NeuStateReveal,
  NeuSurface,
  triggerLightHaptic,
  triggerSuccessHaptic,
} from '@/theme/neu'
import { Palette, Radii, Spacing, TabularNums, TouchTarget, Typography } from '@/theme/tokens'

const QUOTE_TTL_BASELINE_SECONDS = 45

interface ReviewedConfirmQuote {
  inputMint: string
  symbol: string
  outputSymbol: OutputMintSymbol
  spendableRaw: string
  spendableUi: number
  executableOutUi: number | null
  minOutRaw: string
  routeLabels: string[]
  quoteExpiresAt: string
}

function HoldingDetailSkeleton() {
  return (
    <View style={styles.skeletonWrap} accessibilityLabel="Loading holding details">
      <View style={styles.rowBetween}>
        <View style={styles.skeletonCol}>
          <NeuSkeleton width={96} height={24} radius={8} />
          <NeuSkeleton width={148} height={14} radius={6} />
        </View>
        <NeuSkeleton width={128} height={48} radius={Radii.md} />
      </View>

      <NeuSurface depth="raised" style={styles.heroCard}>
        <View style={styles.rowBetween}>
          <NeuSkeleton width={150} height={14} radius={6} />
          <NeuSkeleton width={72} height={14} radius={6} />
        </View>
        <NeuSkeleton width={200} height={36} radius={10} />
        <NeuSkeleton width={120} height={16} radius={6} />
        <View style={styles.hairlineDivider} />
        <View style={styles.rowBetween}>
          <NeuSkeleton width={120} height={14} radius={6} />
          <NeuSkeleton width={88} height={16} radius={6} />
        </View>
        <View style={styles.rowBetween}>
          <NeuSkeleton width={132} height={14} radius={6} />
          <NeuSkeleton width={104} height={16} radius={6} />
        </View>
      </NeuSurface>

      <View style={styles.poolSection}>
        <View style={styles.rowBetween}>
          <NeuSkeleton width={180} height={16} radius={6} />
          <NeuSkeleton width={104} height={48} radius={Radii.md} />
        </View>
        <View style={styles.reserveCols}>
          <View style={styles.reserveCol}>
            <NeuSkeleton width={110} height={12} radius={5} />
            <NeuSkeleton width={96} height={22} radius={6} />
          </View>
          <View style={styles.reserveCol}>
            <NeuSkeleton width={100} height={12} radius={5} />
            <NeuSkeleton width={96} height={22} radius={6} />
          </View>
        </View>
      </View>
    </View>
  )
}

export default function HoldingDetailScreen() {
  const {
    mint,
    isDemo: isDemoParam,
    wallet: walletParam,
  } = useLocalSearchParams<{
    mint: string
    isDemo?: string
    wallet?: string
  }>()
  const router = useRouter()
  const queryClient = useQueryClient()
  const { account, connect, sendRawTransaction } = useSeekerWallet()
  const { apiBaseUrl, outputMint, setOutputMint, sessionToken, isSessionVerified, signSession, pushToken } =
    useExitGuards()

  const [nowMs, setNowMs] = useState(() => Date.now())
  const [reviewedQuote, setReviewedQuote] = useState<ReviewedConfirmQuote | null>(null)
  const [isExecuting, setIsExecuting] = useState(false)
  const [isTogglingWatch, setIsTogglingWatch] = useState(false)
  const [showReserveHistory, setShowReserveHistory] = useState(false)
  const [statusBanner, setStatusBanner] = useState<string | null>(null)
  const [errorBanner, setErrorBanner] = useState<string | null>(null)

  const mintStr = Array.isArray(mint) ? mint[0] : mint || ''
  const isDemoView = (Array.isArray(isDemoParam) ? isDemoParam[0] : isDemoParam) === '1'
  const demoWalletStr = Array.isArray(walletParam) ? walletParam[0] : walletParam || ''
  const queryWallet = isDemoView && demoWalletStr ? demoWalletStr : account?.address

  const holdingQuery = useQuery({
    queryKey: ['holding', apiBaseUrl, mintStr, queryWallet ?? 'none', outputMint],
    enabled: Boolean(mintStr),
    queryFn: () =>
      fetchHoldingDetail(apiBaseUrl, mintStr, {
        walletPubkey: queryWallet,
        outputMint,
      }),
    retry: 1,
  })

  const holding = holdingQuery.data?.holding

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])

  const quoteExpiresAt = holding?.quoteExpiresAt ?? null
  const quoteExpiresMs = quoteExpiresAt ? new Date(quoteExpiresAt).getTime() : null
  const quoteSecondsLeft = quoteExpiresMs !== null ? Math.max(0, Math.ceil((quoteExpiresMs - nowMs) / 1000)) : null
  const isQuoteExpired = holding?.status === 'executable' && quoteSecondsLeft !== null && quoteSecondsLeft === 0

  const isReviewedExpired = Boolean(reviewedQuote && nowMs >= new Date(reviewedQuote.quoteExpiresAt).getTime())

  // Auto-refresh at most once per expired quote timestamp so offline failures never loop
  const lastAutoRefreshedAt = useRef<string | null>(null)
  const { isFetching, refetch } = holdingQuery
  useEffect(() => {
    if (isQuoteExpired && quoteExpiresAt && !isFetching && lastAutoRefreshedAt.current !== quoteExpiresAt) {
      lastAutoRefreshedAt.current = quoteExpiresAt
      void refetch()
    }
  }, [isQuoteExpired, quoteExpiresAt, isFetching, refetch])

  const handleToggleWatch = async () => {
    if (!holding) return
    setErrorBanner(null)
    setStatusBanner(null)

    if (!account) {
      try {
        await connect()
      } catch (err) {
        if (!(err instanceof SeekerConnectError && err.code === 'cancelled')) {
          setErrorBanner(err instanceof Error ? err.message : 'Connect wallet first')
        }
        return
      }
      return
    }

    setIsTogglingWatch(true)
    try {
      let activeToken = sessionToken
      if (!isSessionVerified || !activeToken) {
        const s = await signSession()
        activeToken = s.sessionToken
      }

      if (holding.watch.isWatched) {
        await removeWatch(apiBaseUrl, {
          walletPubkey: account.address,
          mint: holding.mint,
          sessionToken: activeToken,
        })
        setStatusBanner(`Removed -20% pool watch for ${holding.symbol}.`)
      } else {
        const res = await registerWatch(apiBaseUrl, {
          walletPubkey: account.address,
          mint: holding.mint,
          sessionToken: activeToken,
          pushToken,
        })
        triggerSuccessHaptic()
        setStatusBanner(`Watching ${res.watch.poolName || holding.symbol} (-20% USD reserve threshold).`)
      }

      await queryClient.invalidateQueries({ queryKey: ['holding'] })
      await queryClient.invalidateQueries({ queryKey: ['scan'] })
    } catch (err) {
      if (!(err instanceof SeekerConnectError && err.code === 'cancelled')) {
        setErrorBanner(err instanceof Error ? err.message : 'Watch update failed')
      }
    } finally {
      setIsTogglingWatch(false)
    }
  }

  const openConfirmModal = () => {
    if (!holding || !holding.minOutRaw || !holding.quoteExpiresAt || isQuoteExpired) {
      return
    }
    setErrorBanner(null)
    setReviewedQuote({
      inputMint: holding.mint,
      symbol: holding.symbol,
      outputSymbol: holding.outputSymbol,
      spendableRaw: holding.spendableRaw,
      spendableUi: holding.spendableUi,
      executableOutUi: holding.executableOutUi,
      minOutRaw: holding.minOutRaw,
      routeLabels: holding.routeLabels,
      quoteExpiresAt: holding.quoteExpiresAt,
    })
  }

  /**
   * Swap transaction is built & preflight-simulated ONLY after explicit Confirm tap.
   * Enforces the user's reviewed minOutRaw floor both server-side and client-side.
   */
  const handleConfirmExit = async () => {
    if (!reviewedQuote || !account || isReviewedExpired || isFetching) return
    setIsExecuting(true)
    setErrorBanner(null)

    try {
      const built = await buildSwapTx(apiBaseUrl, {
        walletPubkey: account.address,
        inputMint: reviewedQuote.inputMint,
        outputMint: reviewedQuote.outputSymbol,
        amountRaw: reviewedQuote.spendableRaw,
        expectedMinOutRaw: reviewedQuote.minOutRaw,
        slippageBps: 150,
      })

      // Double-check client-side that the built transaction enforces >= reviewed floor
      if (BigInt(built.quote.minOutRaw) < BigInt(reviewedQuote.minOutRaw)) {
        setReviewedQuote(null)
        void refetch()
        setErrorBanner(
          'Rebuilt minimum received dropped below your reviewed floor. Quote refreshed — review before confirming.',
        )
        return
      }

      const txBytes = toUint8Array(built.swapTransactionBase64)
      const signature = await sendRawTransaction(txBytes, {
        commitment: 'confirmed',
        maxRetries: 3,
      })

      triggerSuccessHaptic()
      setReviewedQuote(null)
      router.replace({
        pathname: '/receipt/[signature]',
        params: {
          signature,
          walletPubkey: account.address,
          inputMint: reviewedQuote.inputMint,
          inputSymbol: reviewedQuote.symbol,
          outputMint: reviewedQuote.outputSymbol,
          expectedOutUi: String(built.quote.expectedOutUi),
          ...(built.lastValidBlockHeight ? { lastValidBlockHeight: String(built.lastValidBlockHeight) } : {}),
          ...(built.txMessageHash ? { txMessageHash: built.txMessageHash } : {}),
        },
      })
    } catch (err) {
      setReviewedQuote(null)
      if (err instanceof SeekerConnectError && err.code === 'cancelled') {
        return
      }
      if (err instanceof ApiError && err.code === 'QUOTE_MOVED_WORSE') {
        void refetch()
      }
      setErrorBanner(err instanceof Error ? err.message : 'Swap execution failed')
    } finally {
      setIsExecuting(false)
    }
  }

  const canExit =
    !isDemoView &&
    Boolean(account) &&
    Boolean(holding) &&
    Boolean(holding?.minOutRaw) &&
    BigInt(holding?.spendableRaw || '0') > 0n &&
    holding?.status === 'executable' &&
    !isQuoteExpired &&
    !isFetching

  const gapDescription = holding ? describeExitGap(holding.exitGapPct) : null
  const severeGap = (holding?.exitGapPct ?? 0) >= 15
  const moderateGap = (holding?.exitGapPct ?? 0) >= 5 && !severeGap
  const gapColor = severeGap ? Palette.error : moderateGap ? Palette.warning : Palette.success

  const ttlProgress = quoteSecondsLeft !== null ? Math.min(1, quoteSecondsLeft / QUOTE_TTL_BASELINE_SECONDS) : null

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom', 'left', 'right']}>
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            tintColor={Palette.accent}
            colors={[Palette.accent]}
            progressBackgroundColor={Palette.surfaceElevated}
            refreshing={holdingQuery.isRefetching}
            onRefresh={() => void refetch()}
          />
        }
      >
        {holdingQuery.isLoading ? (
          <HoldingDetailSkeleton />
        ) : holdingQuery.error || !holding ? (
          <NeuBanner
            tone="error"
            action={
              <NeuButton variant="secondary" label="Retry" onPress={() => void refetch()} style={styles.retryBtn} />
            }
          >
            <Text style={[Typography.body, { color: Palette.textPrimary }]}>
              {holdingQuery.error instanceof Error ? holdingQuery.error.message : 'Unable to load holding details'}
            </Text>
          </NeuBanner>
        ) : (
          <NeuStateReveal style={styles.loadedWrap}>
            {/* Token Identity Header (Flat on base surface) */}
            <View style={styles.tokenHeaderSection}>
              <View style={styles.rowBetween}>
                <View style={styles.tokenTitleWrap}>
                  <Text style={Typography.title}>{holding.symbol}</Text>
                  <Text style={Typography.caption} numberOfLines={1}>
                    {holding.name} · {formatShortAddress(holding.mint, 6)}
                  </Text>
                </View>

                <NeuSegmentedControl
                  options={['USDC', 'SKR'] as const}
                  value={outputMint}
                  onChange={setOutputMint}
                  accessibilityLabel="Output token"
                />
              </View>

              <View style={styles.balanceRow}>
                <Text style={Typography.caption}>
                  {isDemoView ? 'Demo Wallet Balance (Read-Only)' : 'Connected Spendable Balance'}
                </Text>
                <Text style={[Typography.bodyStrong, TabularNums]}>
                  {isDemoView || account
                    ? formatTokenAmount(holding.spendableUi, holding.symbol)
                    : 'Wallet not connected (0)'}
                </Text>
              </View>
            </View>

            {/* Focal Hero Card — Position-Sized Exit Truth */}
            <NeuSurface depth="raised" style={styles.heroCard}>
              <View style={styles.rowBetween}>
                <Text style={Typography.caption}>Position-Sized Exit Truth</Text>
                {quoteSecondsLeft !== null ? (
                  <Pressable
                    onPress={() => {
                      triggerLightHaptic()
                      void refetch()
                    }}
                    disabled={isFetching}
                    hitSlop={14}
                    accessibilityRole="button"
                  >
                    <Text
                      style={[
                        Typography.caption,
                        TabularNums,
                        {
                          color: isQuoteExpired ? Palette.warning : Palette.textSecondary,
                        },
                      ]}
                    >
                      {isQuoteExpired
                        ? isFetching
                          ? 'Quote expired — refreshing...'
                          : 'Quote expired — tap to refresh'
                        : `Quote TTL ${quoteSecondsLeft}s`}
                    </Text>
                  </Pressable>
                ) : null}
              </View>

              {ttlProgress !== null ? (
                <NeuProgressBar
                  progress={ttlProgress}
                  color={
                    isQuoteExpired
                      ? Palette.warning
                      : quoteSecondsLeft !== null && quoteSecondsLeft <= 10
                        ? Palette.warning
                        : Palette.accent
                  }
                />
              ) : null}

              <View style={styles.heroFigureBlock}>
                <Text style={Typography.caption}>Full-Position Quote</Text>
                <Text style={[Typography.display, TabularNums]}>
                  {holding.executableOutUi !== null
                    ? formatTokenAmount(holding.executableOutUi, holding.outputSymbol)
                    : '—'}
                </Text>
                <Text style={[Typography.body, TabularNums]}>
                  {holding.executableValueUsd !== null
                    ? `≈ ${formatUsd(holding.executableValueUsd)}`
                    : holding.statusReason || holding.status}
                </Text>
                {gapDescription ? (
                  <Text style={[Typography.bodyStrong, { color: gapColor, marginTop: Spacing.xs }]}>
                    {gapDescription}
                  </Text>
                ) : null}
              </View>

              <View style={styles.hairlineDivider} />

              <View style={styles.breakdownList}>
                <View style={styles.breakdownRow}>
                  <View style={styles.breakdownLabelCol}>
                    <Text style={Typography.caption}>CoinGecko Reference</Text>
                    <Text style={[Typography.caption, TabularNums]}>
                      {holding.referencePriceUsd !== null
                        ? `${formatUsd(holding.referencePriceUsd)} / token`
                        : 'Missing reference price'}
                    </Text>
                  </View>
                  <Text style={[Typography.bodyStrong, TabularNums]}>
                    {holding.referenceValueUsd !== null
                      ? formatUsd(holding.referenceValueUsd)
                      : formatUsd(holding.referencePriceUsd)}
                  </Text>
                </View>

                <View style={styles.breakdownRow}>
                  <Text style={Typography.caption}>Minimum {holding.outputSymbol} Received</Text>
                  <Text style={[Typography.bodyStrong, TabularNums]}>
                    {holding.minOutRaw ? formatExactRawTokenAmount(holding.minOutRaw, 6, holding.outputSymbol) : '—'}
                  </Text>
                </View>
              </View>

              {holding.routeLabels.length > 0 ? (
                <Text style={Typography.caption}>
                  Route: {holding.routeLabels.join(' → ')} · Quotes are estimates until executed on-chain.
                </Text>
              ) : null}
            </NeuSurface>

            {/* Pinned Pool Reserve Watch (-20%) — Flat section with progressive disclosure */}
            <View style={styles.poolSection}>
              <View style={styles.rowBetween}>
                <View style={styles.poolHeaderCol}>
                  <Text style={Typography.bodyStrong}>Pinned Pool Reserve Watch (-20%)</Text>
                  {holding.pinnedPool ? (
                    <Text style={Typography.caption} numberOfLines={1}>
                      {holding.pinnedPool.poolName || 'Primary Pool'} (
                      {formatShortAddress(holding.pinnedPool.poolAddress)})
                    </Text>
                  ) : null}
                </View>

                <NeuButton
                  variant="toggle"
                  selected={holding.watch.isWatched}
                  loading={isTogglingWatch}
                  label={holding.watch.isWatched ? 'Watching' : 'Watch -20%'}
                  leftSlot={
                    holding.watch.isWatched ? <NeuIcon name="check" color={Palette.accent} size={13} /> : undefined
                  }
                  onPress={() => void handleToggleWatch()}
                  style={styles.watchToggle}
                />
              </View>

              {holding.pinnedPool ? (
                <>
                  {holding.pinnedPool.baselineResetReason ? (
                    <NeuBanner tone="warning">
                      <Text style={[Typography.body, { color: Palette.textPrimary }]}>
                        {holding.pinnedPool.baselineResetReason}
                      </Text>
                    </NeuBanner>
                  ) : null}

                  <View style={styles.reserveCols}>
                    <View style={styles.reserveCol}>
                      <Text style={Typography.caption}>Current USD Reserve</Text>
                      <Text style={[Typography.title, TabularNums]}>
                        {formatUsd(holding.pinnedPool.currentReserveUsd)}
                      </Text>
                      <Text style={[Typography.caption, TabularNums]}>
                        Checked {formatTimestamp(holding.pinnedPool.lastCheckedAt)}
                      </Text>
                    </View>
                    <View style={styles.reserveCol}>
                      <Text style={Typography.caption}>Baseline Reserve</Text>
                      <Text style={[Typography.title, TabularNums]}>
                        {formatUsd(holding.pinnedPool.baselineReserveUsd)}
                      </Text>
                      <Text style={[Typography.caption, TabularNums]}>
                        Since {formatTimestamp(holding.pinnedPool.baselineAt)}
                      </Text>
                    </View>
                  </View>

                  {holding.pinnedPool.reserveChangePct !== null ? (
                    <Text style={[Typography.body, TabularNums]}>
                      This pool&apos;s USD reserve changed by{' '}
                      <Text
                        style={{
                          color:
                            holding.pinnedPool.reserveChangePct <= -15
                              ? Palette.error
                              : holding.pinnedPool.reserveChangePct < 0
                                ? Palette.warning
                                : Palette.success,
                          fontWeight: '600',
                        }}
                      >
                        {holding.pinnedPool.reserveChangePct.toFixed(1)}%
                      </Text>{' '}
                      since {formatTimestamp(holding.pinnedPool.baselineAt)}.
                    </Text>
                  ) : null}

                  {holding.reserveHistory.length > 0 ? (
                    <View style={styles.disclosureWrap}>
                      <NeuDisclosure
                        title={`Recent Reserve Snapshots (${holding.reserveHistory.length})`}
                        expanded={showReserveHistory}
                        onToggle={() => setShowReserveHistory((v) => !v)}
                      >
                        <View style={styles.historyList}>
                          {holding.reserveHistory
                            .slice(-5)
                            .reverse()
                            .map((snap, idx, arr) => (
                              <View
                                key={`${snap.capturedAt}-${idx}`}
                                style={[styles.historyRow, idx < arr.length - 1 && styles.historyRowDivider]}
                              >
                                <Text style={[Typography.caption, TabularNums]}>
                                  {formatTimestamp(snap.capturedAt)}
                                </Text>
                                <Text style={[Typography.caption, TabularNums, { color: Palette.textPrimary }]}>
                                  {formatUsd(snap.reserveUsd)}
                                </Text>
                              </View>
                            ))}
                        </View>
                      </NeuDisclosure>
                    </View>
                  ) : null}
                </>
              ) : (
                <Text style={Typography.body}>No CoinGecko liquidity pool pinned yet for this mint.</Text>
              )}
            </View>

            {statusBanner ? (
              <NeuBanner tone="info">
                <Text style={[Typography.body, { color: Palette.textPrimary }]}>{statusBanner}</Text>
              </NeuBanner>
            ) : null}

            {errorBanner ? (
              <NeuBanner tone="error">
                <Text style={[Typography.body, { color: Palette.textPrimary }]}>{errorBanner}</Text>
              </NeuBanner>
            ) : null}

            {/* Single Primary Exit CTA */}
            <View style={styles.ctaSection}>
              {isDemoView ? (
                <View style={styles.demoNotice}>
                  <Text style={Typography.body}>
                    Viewing Demo Wallet read-only quote. Connect a funded wallet holding {holding.symbol} to execute a
                    live mainnet exit.
                  </Text>
                  {!account ? (
                    <NeuButton variant="primary" label="Connect Wallet" onPress={() => void connect()} />
                  ) : null}
                </View>
              ) : !account ? (
                <NeuButton variant="primary" label="Connect Wallet to Exit Position" onPress={() => void connect()} />
              ) : BigInt(holding.spendableRaw || '0') === 0n ? (
                <Text style={Typography.body}>
                  Connected wallet holds 0 spendable {holding.symbol}. Connect a funded wallet holding {holding.symbol}{' '}
                  to execute a mainnet exit.
                </Text>
              ) : (
                <NeuButton
                  variant="primary"
                  disabled={!canExit}
                  label={
                    canExit
                      ? `Exit 100% ${holding.symbol} → ${holding.outputSymbol}`
                      : isQuoteExpired
                        ? 'Quote Expired — Tap Timer Above to Refresh'
                        : holding.statusReason || 'Quote Unavailable'
                  }
                  onPress={openConfirmModal}
                  testID="open-exit-confirm"
                />
              )}
            </View>

            <CoinGeckoAttribution compact />
          </NeuStateReveal>
        )}
      </ScrollView>

      {/* Pre-Sign Confirmation Sheet (bound to snapshotted reviewed quote) */}
      <Modal
        visible={Boolean(reviewedQuote)}
        transparent
        animationType="slide"
        statusBarTranslucent
        onRequestClose={() => {
          if (!isExecuting) setReviewedQuote(null)
        }}
      >
        <View style={styles.modalOverlay}>
          <Pressable
            style={styles.modalBackdropTap}
            onPress={() => {
              if (!isExecuting) setReviewedQuote(null)
            }}
          />
          <NeuSurface depth="raised" radius={Radii.sheet} style={styles.modalSheet}>
            <View style={styles.sheetHandle} />
            <Text style={Typography.title}>Confirm Mainnet Exit</Text>
            <Text style={Typography.body}>
              Transaction is built and preflight-simulated right after you tap Confirm, enforcing at least your reviewed
              minimum received.
            </Text>

            {reviewedQuote ? (
              <View style={styles.modalDetails}>
                <View style={[styles.rowBetween, styles.modalDetailRow]}>
                  <Text style={Typography.caption}>Selling (100% spendable)</Text>
                  <Text style={[Typography.bodyStrong, TabularNums]}>
                    {formatTokenAmount(reviewedQuote.spendableUi, reviewedQuote.symbol)}
                  </Text>
                </View>
                <View style={[styles.rowBetween, styles.modalDetailRow]}>
                  <Text style={Typography.caption}>Estimated Output</Text>
                  <Text style={[Typography.bodyStrong, TabularNums]}>
                    {formatTokenAmount(reviewedQuote.executableOutUi, reviewedQuote.outputSymbol)}
                  </Text>
                </View>
                <View style={[styles.rowBetween, styles.modalDetailRow]}>
                  <Text style={Typography.caption}>Minimum Received (1.5% slip)</Text>
                  <Text style={[Typography.bodyStrong, TabularNums]}>
                    {formatExactRawTokenAmount(reviewedQuote.minOutRaw, 6, reviewedQuote.outputSymbol)}
                  </Text>
                </View>
                <View style={styles.rowBetween}>
                  <Text style={Typography.caption}>Platform / Priority Fee Cap</Text>
                  <Text style={[Typography.bodyStrong, TabularNums]}>0 bps · ≤ 0.001 SOL</Text>
                </View>
              </View>
            ) : null}

            {isReviewedExpired ? (
              <NeuBanner tone="error">
                <Text style={[Typography.body, { color: Palette.textPrimary }]}>
                  Reviewed quote expired. Close and refresh before confirming.
                </Text>
              </NeuBanner>
            ) : null}

            <View style={styles.modalButtonRow}>
              <NeuButton
                variant="secondary"
                label="Cancel"
                disabled={isExecuting}
                onPress={() => setReviewedQuote(null)}
                style={styles.flexBtn}
              />
              <NeuButton
                variant="primary"
                label="Confirm & Sign"
                loading={isExecuting}
                disabled={isReviewedExpired || isFetching}
                onPress={() => void handleConfirmExit()}
                style={styles.flexBtn}
                testID="confirm-exit-sign"
              />
            </View>
          </NeuSurface>
        </View>
      </Modal>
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
    paddingTop: Spacing.sm,
    paddingBottom: Spacing.xl,
  },
  loadedWrap: {
    gap: Spacing.lg,
  },
  skeletonWrap: {
    gap: Spacing.lg,
  },
  skeletonCol: {
    gap: Spacing.sm,
  },
  tokenHeaderSection: {
    gap: Spacing.md,
  },
  tokenTitleWrap: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
  },
  balanceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
    paddingTop: Spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Palette.hairline,
  },
  heroCard: {
    padding: Spacing.screen,
    gap: Spacing.base,
  },
  heroFigureBlock: {
    gap: Spacing.xs,
  },
  hairlineDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: Palette.hairline,
  },
  breakdownList: {
    gap: Spacing.md,
  },
  breakdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
  },
  breakdownLabelCol: {
    gap: 2,
    flex: 1,
  },
  poolSection: {
    gap: Spacing.base,
    paddingTop: Spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Palette.hairline,
  },
  poolHeaderCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  watchToggle: {
    flexShrink: 0,
  },
  reserveCols: {
    flexDirection: 'row',
    gap: Spacing.base,
  },
  reserveCol: {
    flex: 1,
    gap: Spacing.xs,
  },
  disclosureWrap: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Palette.hairline,
  },
  historyList: {
    paddingBottom: Spacing.xs,
  },
  historyRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: Spacing.sm,
  },
  historyRowDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Palette.hairline,
  },
  ctaSection: {
    paddingTop: Spacing.xs,
  },
  demoNotice: {
    gap: Spacing.base,
  },
  retryBtn: {
    alignSelf: 'flex-start',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: Palette.scrim,
    justifyContent: 'flex-end',
  },
  modalBackdropTap: {
    flex: 1,
  },
  modalSheet: {
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    paddingHorizontal: Spacing.screen,
    paddingTop: Spacing.md,
    paddingBottom: Spacing.xl,
    gap: Spacing.base,
  },
  sheetHandle: {
    width: 36,
    height: 4,
    borderRadius: Radii.pill,
    backgroundColor: Palette.hairline,
    alignSelf: 'center',
    marginBottom: Spacing.xs,
  },
  modalDetails: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: Palette.hairline,
    paddingVertical: Spacing.md,
    gap: Spacing.md,
  },
  modalDetailRow: {
    minHeight: TouchTarget.minHeight / 2,
  },
  modalButtonRow: {
    flexDirection: 'row',
    gap: Spacing.md,
    paddingTop: Spacing.xs,
  },
  flexBtn: {
    flex: 1,
  },
})
