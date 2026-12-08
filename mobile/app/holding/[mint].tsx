import { SeekerConnectError } from '@solana-mobile/seeker-connect-react-native'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { toUint8Array } from 'js-base64'
import React, { useEffect, useRef, useState } from 'react'
import { Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { CoinGeckoAttribution } from '@/components/coingecko-attribution'
import { useExitGuards } from '@/components/exitguards-provider'
import { useSeekerWallet } from '@/components/seeker-wallet-provider'
import { ApiError, buildSwapTx, fetchHoldingDetail, registerWatch, removeWatch } from '@/lib/api'
import {
  formatExactRawTokenAmount,
  formatShortAddress,
  formatTimestamp,
  formatTokenAmount,
  formatUsd,
} from '@/lib/format'
import { getOutputMintDecimals, type OutputMintSymbol } from '@/lib/types'
import {
  AmbientGlow,
  GlowTone,
  NeuBanner,
  NeuButton,
  NeuDisclosure,
  NeuIcon,
  NeuProgressBar,
  NeuSegmentedControl,
  NeuSkeleton,
  NeuStateReveal,
  NeuSurface,
  NeuToast,
  StatusPill,
  StatusTone,
  TokenAvatar,
  triggerLightHaptic,
  triggerSuccessHaptic,
} from '@/theme/neu'
import { Palette, Radii, Spacing, TabularNums, Typography } from '@/theme/tokens'

const QUOTE_TTL_BASELINE_SECONDS = 45

interface ReviewedConfirmQuote {
  walletPubkey: string
  apiBaseUrl: string
  inputMint: string
  symbol: string
  outputSymbol: OutputMintSymbol
  spendableRaw: string
  spendableUi: number
  executableOutUi: number | null
  minOutRaw: string
  routeLabels: string[]
  quoteExpiresAt: string
  localExpiresAtMs: number
}

function getDetailGapMeta(
  exitGapPct: number | null,
): { label: string; tone: StatusTone; glow: GlowTone; barColor: string; keptPct: number; barProgress: number } | null {
  if (exitGapPct === null || !Number.isFinite(exitGapPct)) return null
  const keptPct = Math.max(0, 100 - exitGapPct)
  const barProgress = Math.max(0, Math.min(1, keptPct / 100))
  if (exitGapPct >= 15) {
    return {
      label: `-${exitGapPct.toFixed(1)}% vs paper · High slippage`,
      tone: 'danger',
      glow: 'danger',
      barColor: Palette.error,
      keptPct,
      barProgress,
    }
  }
  if (exitGapPct >= 5) {
    return {
      label: `-${exitGapPct.toFixed(1)}% vs paper · Moderate loss`,
      tone: 'warn',
      glow: 'warning',
      barColor: Palette.warning,
      keptPct,
      barProgress,
    }
  }
  if (exitGapPct >= 0.1) {
    return {
      label: `-${exitGapPct.toFixed(1)}% vs paper · Clean exit`,
      tone: 'good',
      glow: 'emerald',
      barColor: Palette.accent,
      keptPct,
      barProgress,
    }
  }
  if (exitGapPct <= -0.1) {
    return {
      label: `+${Math.abs(exitGapPct).toFixed(1)}% above paper`,
      tone: 'good',
      glow: 'emerald',
      barColor: Palette.accent,
      keptPct,
      barProgress: 1,
    }
  }
  return {
    label: 'Matches paper value',
    tone: 'good',
    glow: 'emerald',
    barColor: Palette.accent,
    keptPct: 100,
    barProgress: 1,
  }
}

function HoldingDetailSkeleton() {
  return (
    <View style={styles.skeletonWrap} accessibilityLabel="Loading holding details">
      <View style={styles.rowBetween}>
        <View style={styles.tokenIdentity}>
          <NeuSkeleton width={44} height={44} radius={22} />
          <View style={styles.skeletonCol}>
            <NeuSkeleton width={88} height={22} radius={6} />
            <NeuSkeleton width={104} height={15} radius={5} />
          </View>
        </View>
        <NeuSkeleton width={132} height={44} radius={Radii.pill} />
      </View>

      <View style={styles.heroCenter}>
        <NeuSkeleton width={120} height={16} radius={6} />
        <NeuSkeleton width={230} height={46} radius={12} />
        <NeuSkeleton width={200} height={28} radius={Radii.pill} />
      </View>

      <View style={styles.statGrid}>
        <NeuSurface depth="raised" style={styles.statTile}>
          <NeuSkeleton width={96} height={24} radius={6} />
          <NeuSkeleton width={80} height={14} radius={5} />
        </NeuSurface>
        <NeuSurface depth="raised" style={styles.statTile}>
          <NeuSkeleton width={108} height={24} radius={6} />
          <NeuSkeleton width={88} height={14} radius={5} />
        </NeuSurface>
      </View>

      <NeuSurface depth="raised" style={styles.poolCard}>
        <View style={styles.rowBetween}>
          <View style={styles.skeletonCol}>
            <NeuSkeleton width={124} height={20} radius={6} />
            <NeuSkeleton width={104} height={14} radius={5} />
          </View>
          <NeuSkeleton width={96} height={46} radius={Radii.pill} />
        </View>
      </NeuSurface>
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
  const {
    apiBaseUrl,
    outputMint,
    setOutputMint,
    sessionToken,
    isSessionVerified,
    signSession,
    clearSession,
    pushToken,
  } = useExitGuards()

  const [nowMs, setNowMs] = useState(() => Date.now())
  const [reviewedQuoteState, setReviewedQuote] = useState<ReviewedConfirmQuote | null>(null)
  const [isExecuting, setIsExecuting] = useState(false)
  const [isTogglingWatch, setIsTogglingWatch] = useState(false)
  const [showDetails, setShowDetails] = useState(false)
  const [toast, setToast] = useState<{ message: string; tone: 'info' | 'warning' | 'error' } | null>(null)
  const [errorBanner, setErrorBanner] = useState<string | null>(null)
  const mountedRef = useRef(true)
  const activeWalletRef = useRef<string | undefined>(account?.address)
  const activeApiUrlRef = useRef<string>(apiBaseUrl)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    activeWalletRef.current = account?.address
    activeApiUrlRef.current = apiBaseUrl
  }, [account?.address, apiBaseUrl])

  // Bind reviewed quote strictly to the active wallet & API origin without cascading effect setState
  const reviewedQuote =
    reviewedQuoteState &&
    reviewedQuoteState.walletPubkey === account?.address &&
    reviewedQuoteState.apiBaseUrl === apiBaseUrl
      ? reviewedQuoteState
      : null

  const mintStr = Array.isArray(mint) ? mint[0] : mint || ''
  const isDemoView = (Array.isArray(isDemoParam) ? isDemoParam[0] : isDemoParam) === '1'
  const requestedWallet = (Array.isArray(walletParam) ? walletParam[0] : walletParam || '').trim()
  const isWalletMismatch = Boolean(
    !isDemoView && requestedWallet && account?.address && requestedWallet !== account.address,
  )
  const queryWallet = isDemoView ? requestedWallet || undefined : requestedWallet || account?.address
  const detailSessionToken =
    !isDemoView && !isWalletMismatch && account && queryWallet === account.address ? sessionToken : null

  const holdingQuery = useQuery({
    queryKey: ['holding', apiBaseUrl, mintStr, queryWallet ?? 'none', outputMint, Boolean(detailSessionToken)],
    enabled: Boolean(mintStr),
    queryFn: () =>
      fetchHoldingDetail(apiBaseUrl, mintStr, {
        walletPubkey: queryWallet,
        outputMint,
        sessionToken: detailSessionToken,
      }),
    retry: 1,
  })

  const holding = holdingQuery.data?.holding

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])

  // Derive local expiry from server-provided relative quoteTtlMs when available
  // so device clock skew cannot trigger an infinite refresh loop.
  const quoteExpiresAt = holding?.quoteExpiresAt ?? null
  const quoteExpiresMs =
    holding &&
    typeof holding.quoteTtlMs === 'number' &&
    Number.isFinite(holding.quoteTtlMs) &&
    holdingQuery.dataUpdatedAt > 0
      ? holdingQuery.dataUpdatedAt + holding.quoteTtlMs
      : quoteExpiresAt
        ? new Date(quoteExpiresAt).getTime()
        : null
  const hasPositiveMinOut = Boolean(
    holding?.minOutRaw && /^\d+$/.test(holding.minOutRaw) && BigInt(holding.minOutRaw) > 0n,
  )
  const hasValidQuote = Boolean(hasPositiveMinOut && quoteExpiresMs !== null)
  const quoteSecondsLeft = quoteExpiresMs !== null ? Math.max(0, Math.ceil((quoteExpiresMs - nowMs) / 1000)) : null
  const isQuoteExpired = hasValidQuote && quoteSecondsLeft !== null && quoteSecondsLeft === 0

  const isReviewedExpired = Boolean(reviewedQuote && nowMs >= reviewedQuote.localExpiresAtMs)

  // Auto-refresh at most once per expired quote timestamp so offline failures never loop
  const lastAutoRefreshedAt = useRef<string | null>(null)
  const { isFetching, refetch } = holdingQuery
  useEffect(() => {
    const quoteKey = `${quoteExpiresAt ?? ''}:${holdingQuery.dataUpdatedAt}`
    if (isQuoteExpired && quoteExpiresAt && !isFetching && lastAutoRefreshedAt.current !== quoteKey) {
      lastAutoRefreshedAt.current = quoteKey
      void refetch()
    }
  }, [isQuoteExpired, quoteExpiresAt, holdingQuery.dataUpdatedAt, isFetching, refetch])

  const handleConnectWallet = async () => {
    try {
      await connect()
    } catch (err) {
      if (!(err instanceof SeekerConnectError && err.code === 'cancelled')) {
        setToast({ message: err instanceof Error ? err.message : 'Wallet connection failed', tone: 'error' })
      }
    }
  }

  const handleToggleWatch = async () => {
    if (!holding || isDemoView || isWalletMismatch) return
    setErrorBanner(null)

    if (!account) {
      await handleConnectWallet()
      return
    }

    setIsTogglingWatch(true)
    try {
      const executeWatchMutation = async (tokenToUse: string) => {
        if (holding.watch.isWatched) {
          await removeWatch(apiBaseUrl, {
            walletPubkey: account.address,
            mint: holding.mint,
            sessionToken: tokenToUse,
          })
          setToast({ message: `Stopped alerts for ${holding.symbol}`, tone: 'info' })
        } else {
          const res = await registerWatch(apiBaseUrl, {
            walletPubkey: account.address,
            mint: holding.mint,
            sessionToken: tokenToUse,
            pushToken,
          })
          triggerSuccessHaptic()
          setToast({
            message:
              res?.watch?.pushTokenRegistered === false
                ? `Watching ${holding.symbol} — enable notifications in Settings to receive alerts`
                : `Watching ${holding.symbol} (-20% pool drop)`,
            tone: res?.watch?.pushTokenRegistered === false ? 'warning' : 'info',
          })
        }
      }

      let activeToken = sessionToken
      if (!isSessionVerified || !activeToken) {
        const s = await signSession()
        activeToken = s.sessionToken
      }

      try {
        await executeWatchMutation(activeToken)
      } catch (err) {
        // Recover cleanly from an expired or invalidated server session by re-signing once
        if (err instanceof ApiError && err.status === 401) {
          await clearSession?.()
          const refreshed = await signSession()
          await executeWatchMutation(refreshed.sessionToken)
        } else {
          throw err
        }
      }

      await queryClient.invalidateQueries({ queryKey: ['holding'] })
      await queryClient.invalidateQueries({ queryKey: ['scan'] })
    } catch (err) {
      if (!(err instanceof SeekerConnectError && err.code === 'cancelled')) {
        setToast({ message: err instanceof Error ? err.message : 'Watch update failed', tone: 'error' })
      }
    } finally {
      setIsTogglingWatch(false)
    }
  }

  const openConfirmModal = () => {
    if (
      isDemoView ||
      isWalletMismatch ||
      !holding ||
      !account ||
      !hasValidQuote ||
      !holding.minOutRaw ||
      !holding.quoteExpiresAt ||
      quoteExpiresMs === null ||
      isQuoteExpired
    ) {
      return
    }
    setErrorBanner(null)
    setReviewedQuote({
      walletPubkey: account.address,
      apiBaseUrl,
      inputMint: holding.mint,
      symbol: holding.symbol,
      outputSymbol: holding.outputSymbol,
      spendableRaw: holding.spendableRaw,
      spendableUi: holding.spendableUi,
      executableOutUi: holding.executableOutUi,
      minOutRaw: holding.minOutRaw,
      routeLabels: holding.routeLabels,
      quoteExpiresAt: holding.quoteExpiresAt,
      localExpiresAtMs: quoteExpiresMs,
    })
  }

  /**
   * Swap transaction is built & preflight-simulated ONLY after explicit Confirm tap.
   * Enforces the user's reviewed minOutRaw floor both server-side and client-side.
   */
  const handleConfirmExit = async () => {
    if (!reviewedQuote || !account || isFetching) return
    if (Date.now() >= reviewedQuote.localExpiresAtMs) {
      setReviewedQuote(null)
      void refetch()
      setErrorBanner('Quote expired before signing. Fetching a fresh quote to review.')
      return
    }
    setIsExecuting(true)
    setErrorBanner(null)

    try {
      const built = await buildSwapTx(reviewedQuote.apiBaseUrl, {
        walletPubkey: reviewedQuote.walletPubkey,
        inputMint: reviewedQuote.inputMint,
        outputMint: reviewedQuote.outputSymbol,
        amountRaw: reviewedQuote.spendableRaw,
        expectedMinOutRaw: reviewedQuote.minOutRaw,
        slippageBps: 150,
      })

      // Abort if user navigated away, switched wallets/origin, or quote expired while building
      if (
        !mountedRef.current ||
        activeWalletRef.current !== reviewedQuote.walletPubkey ||
        activeApiUrlRef.current !== reviewedQuote.apiBaseUrl
      ) {
        return
      }

      if (Date.now() >= reviewedQuote.localExpiresAtMs) {
        setReviewedQuote(null)
        void refetch()
        setErrorBanner('Reviewed quote expired while preparing the transaction. Refresh and review again.')
        return
      }

      if (
        built.quote.inputMint !== reviewedQuote.inputMint ||
        built.quote.outputSymbol !== reviewedQuote.outputSymbol ||
        built.quote.inAmountRaw !== reviewedQuote.spendableRaw
      ) {
        setReviewedQuote(null)
        void refetch()
        setErrorBanner('Swap parameters changed during build. Quote refreshed — review before confirming.')
        return
      }

      if (BigInt(built.quote.minOutRaw) <= 0n || BigInt(built.quote.minOutRaw) < BigInt(reviewedQuote.minOutRaw)) {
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
          walletPubkey: reviewedQuote.walletPubkey,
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
      if (err instanceof ApiError && (err.code === 'QUOTE_MOVED_WORSE' || err.code === 'BALANCE_CHANGED')) {
        void refetch()
      }
      setErrorBanner(err instanceof Error ? err.message : 'Swap execution failed')
    } finally {
      if (mountedRef.current) {
        setIsExecuting(false)
      }
    }
  }

  // Gate exit executability on a valid positive Jupiter route & spendable balance,
  // NOT on CoinGecko spot price availability (so missing_reference_price never traps funds).
  const canExit =
    !isDemoView &&
    !isWalletMismatch &&
    Boolean(account) &&
    Boolean(holding) &&
    hasValidQuote &&
    BigInt(holding?.spendableRaw || '0') > 0n &&
    !holding?.isFrozen &&
    holding?.status !== 'already_in_output' &&
    !isQuoteExpired &&
    !isFetching

  const isPartialAtaExit = Boolean(
    holding &&
    BigInt(holding.rawBalance || '0') > BigInt(holding.spendableRaw || '0') &&
    BigInt(holding.spendableRaw || '0') > 0n,
  )

  const gapMeta = holding ? getDetailGapMeta(holding.exitGapPct) : null
  const ttlProgress = quoteSecondsLeft !== null ? Math.min(1, quoteSecondsLeft / QUOTE_TTL_BASELINE_SECONDS) : null

  const minSummaryDisplay = holding
    ? holding.minOutRaw
      ? formatExactRawTokenAmount(holding.minOutRaw, getOutputMintDecimals(holding.outputSymbol), holding.outputSymbol)
      : holding.minOutUi !== null && holding.minOutUi !== undefined
        ? formatTokenAmount(holding.minOutUi, holding.outputSymbol)
        : '—'
    : '—'

  const responseOutputPriceUsd = holdingQuery.data?.outputPriceUsd ?? holding?.outputPriceUsd ?? null
  const effectiveOutputPriceUsd = holding
    ? holding.executableOutUi && holding.executableOutUi > 0 && holding.executableValueUsd
      ? holding.executableValueUsd / holding.executableOutUi
      : responseOutputPriceUsd && responseOutputPriceUsd > 0
        ? responseOutputPriceUsd
        : holding.outputSymbol === 'USDC'
          ? 1
          : null
    : null

  const paperSummaryDisplay = holding
    ? holding.referenceValueUsd !== null && effectiveOutputPriceUsd && effectiveOutputPriceUsd > 0
      ? formatTokenAmount(holding.referenceValueUsd / effectiveOutputPriceUsd, holding.outputSymbol)
      : holding.referenceValueUsd !== null
        ? formatUsd(holding.referenceValueUsd)
        : formatUsd(holding.referencePriceUsd)
    : '—'

  const reserveDeltaTone: StatusTone =
    holding?.pinnedPool?.reserveChangePct !== null && holding?.pinnedPool?.reserveChangePct !== undefined
      ? holding.pinnedPool.reserveChangePct <= -15
        ? 'danger'
        : holding.pinnedPool.reserveChangePct < 0
          ? 'warn'
          : 'good'
      : 'neutral'

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom', 'left', 'right']}>
      <AmbientGlow tone={gapMeta?.glow ?? 'emerald'} />
      <Stack.Screen options={{ title: holding?.symbol || 'Exit Quote' }} />

      <ScrollView
        style={styles.scroll}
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
              {holdingQuery.error instanceof Error ? holdingQuery.error.message : 'Could not load exit quote'}
            </Text>
          </NeuBanner>
        ) : (
          <NeuStateReveal style={styles.loadedWrap}>
            {/* Token Bar + Currency Pill Toggle */}
            <View style={styles.rowBetween}>
              <View style={styles.tokenIdentity}>
                <TokenAvatar symbol={holding.symbol} imageUrl={holding.imageUrl} size={44} />
                <View style={styles.tokenTitleWrap}>
                  <View style={styles.symbolRow}>
                    <Text style={Typography.title} numberOfLines={1}>
                      {holding.symbol}
                    </Text>
                    {isDemoView ? <StatusPill label="DEMO" tone="accent" /> : null}
                    {isWalletMismatch ? <StatusPill label="READ-ONLY" tone="warn" /> : null}
                  </View>
                  <Text style={[Typography.label, TabularNums]} numberOfLines={1}>
                    {isDemoView || queryWallet
                      ? formatTokenAmount(holding.spendableUi, holding.symbol)
                      : 'Wallet not connected'}
                  </Text>
                </View>
              </View>

              <NeuSegmentedControl
                options={['USDC', 'SOL', 'SKR'] as const}
                value={outputMint}
                onChange={setOutputMint}
                accessibilityLabel="Output token"
              />
            </View>

            {/* Cross-Wallet Alert Guard Banner */}
            {isWalletMismatch ? (
              <NeuBanner tone="warning">
                <Text style={[Typography.label, { color: Palette.textPrimary }]} testID="wallet-mismatch-banner">
                  Alert for wallet {formatShortAddress(requestedWallet, 4)} (read-only). Switch to that wallet to exit
                  or manage alerts.
                </Text>
              </NeuBanner>
            ) : null}

            {/* Centered Hero Focal Point (inspired by reference primary screen) */}
            <View style={styles.heroCenter}>
              <Text style={Typography.body}>Real exit payout</Text>
              <Text style={[Typography.hero, TabularNums, styles.heroNumber]} adjustsFontSizeToFit numberOfLines={1}>
                {holding.executableOutUi !== null
                  ? formatTokenAmount(holding.executableOutUi, holding.outputSymbol)
                  : '—'}
              </Text>

              {gapMeta ? (
                <Text
                  style={[
                    Typography.bodyStrong,
                    TabularNums,
                    styles.centerText,
                    {
                      color:
                        gapMeta.tone === 'danger'
                          ? Palette.error
                          : gapMeta.tone === 'warn'
                            ? Palette.warning
                            : Palette.accent,
                    },
                  ]}
                >
                  {gapMeta.label}
                </Text>
              ) : holding.statusReason ? (
                <Text style={[Typography.body, styles.centerText]}>{holding.statusReason}</Text>
              ) : null}

              {/* Live Quote Freshness & Value Retained Bar */}
              <View style={styles.meterBlock}>
                <View style={styles.rowBetween}>
                  <Text style={Typography.label}>
                    {gapMeta ? `${gapMeta.keptPct.toFixed(0)}% of paper value` : 'Quote status'}
                  </Text>
                  {quoteSecondsLeft !== null ? (
                    <Pressable
                      onPress={() => {
                        triggerLightHaptic()
                        void refetch()
                      }}
                      disabled={isFetching}
                      hitSlop={12}
                      accessibilityRole="button"
                    >
                      <Text
                        style={[
                          Typography.label,
                          TabularNums,
                          {
                            color: isQuoteExpired || quoteSecondsLeft <= 10 ? Palette.warning : Palette.textSecondary,
                          },
                        ]}
                      >
                        {isQuoteExpired
                          ? isFetching
                            ? 'Refreshing…'
                            : 'Expired · Refresh'
                          : `Fresh ${quoteSecondsLeft}s`}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>

                {gapMeta ? (
                  <NeuProgressBar progress={gapMeta.barProgress} color={gapMeta.barColor} height={5} />
                ) : ttlProgress !== null ? (
                  <NeuProgressBar
                    progress={ttlProgress}
                    color={isQuoteExpired ? Palette.warning : Palette.accent}
                    height={5}
                  />
                ) : null}
              </View>
            </View>

            {/* Two-Tile Key Figures (both in selected output currency) */}
            <View style={styles.statGrid}>
              <NeuSurface depth="raised" radius={Radii.lg} style={styles.statTile}>
                <Text style={[Typography.title, TabularNums]} numberOfLines={1} adjustsFontSizeToFit>
                  {paperSummaryDisplay}
                </Text>
                <Text style={Typography.label}>Paper value</Text>
              </NeuSurface>

              <NeuSurface depth="raised" radius={Radii.lg} style={styles.statTile}>
                <Text style={[Typography.title, TabularNums]} numberOfLines={1} adjustsFontSizeToFit>
                  {minSummaryDisplay}
                </Text>
                <Text style={Typography.label}>Min guaranteed</Text>
              </NeuSurface>
            </View>

            {/* Pool Liquidity Card */}
            <NeuSurface depth="raised" radius={Radii.lg} style={styles.poolCard}>
              <View style={styles.rowBetween}>
                <View style={styles.poolHeaderCol}>
                  <Text style={Typography.subtitle}>Pool Liquidity</Text>
                  <Text style={Typography.label}>Alert on -20% drop</Text>
                </View>

                {isDemoView || isWalletMismatch ? (
                  <StatusPill label={isDemoView ? 'Preview' : 'Read-only'} tone="neutral" size="md" />
                ) : (
                  <NeuButton
                    variant="toggle"
                    selected={holding.watch.isWatched}
                    loading={isTogglingWatch}
                    label={holding.watch.isWatched ? 'Watching' : 'Watch'}
                    leftSlot={
                      holding.watch.isWatched ? <NeuIcon name="check" color={Palette.accent} size={14} /> : undefined
                    }
                    onPress={() => void handleToggleWatch()}
                    style={styles.watchToggle}
                  />
                )}
              </View>

              {holding.pinnedPool ? (
                <>
                  {holding.pinnedPool.baselineResetReason ? (
                    <NeuBanner tone="warning">
                      <Text style={[Typography.label, { color: Palette.textPrimary }]}>
                        {holding.pinnedPool.baselineResetReason}
                      </Text>
                    </NeuBanner>
                  ) : null}

                  <View style={styles.rowBetween}>
                    <View style={styles.reserveStatCol}>
                      <Text style={[Typography.heading, TabularNums]}>
                        {formatUsd(holding.pinnedPool.currentReserveUsd)}
                      </Text>
                      <Text style={Typography.label}>Current pool reserve</Text>
                    </View>

                    {holding.pinnedPool.reserveChangePct !== null ? (
                      <Text
                        style={[
                          Typography.subtitle,
                          TabularNums,
                          {
                            color:
                              reserveDeltaTone === 'danger'
                                ? Palette.error
                                : reserveDeltaTone === 'warn'
                                  ? Palette.warning
                                  : Palette.accent,
                          },
                        ]}
                      >
                        {`${holding.pinnedPool.reserveChangePct > 0 ? '+' : ''}${holding.pinnedPool.reserveChangePct.toFixed(1)}%`}
                      </Text>
                    ) : null}
                  </View>
                </>
              ) : (
                <Text style={Typography.body}>No liquidity pool tracked yet.</Text>
              )}
            </NeuSurface>

            {errorBanner ? (
              <NeuBanner tone="error">
                <Text style={[Typography.bodyStrong, { color: Palette.textPrimary }]}>{errorBanner}</Text>
              </NeuBanner>
            ) : null}

            {/* Collapsible Technical & Pool History Details */}
            <NeuSurface depth="inset" radius={Radii.lg} style={styles.detailsCard}>
              <NeuDisclosure
                title="Quote & pool details"
                expanded={showDetails}
                onToggle={() => setShowDetails((v) => !v)}
              >
                <View style={styles.detailsList}>
                  {holding.referencePriceUsd !== null ? (
                    <View style={styles.detailRow}>
                      <Text style={Typography.label}>Spot price</Text>
                      <Text style={[Typography.bodyStrong, TabularNums]}>{formatUsd(holding.referencePriceUsd)}</Text>
                    </View>
                  ) : null}
                  {holding.referenceValueUsd !== null ? (
                    <View style={styles.detailRow}>
                      <Text style={Typography.label}>Paper USD value</Text>
                      <Text style={[Typography.bodyStrong, TabularNums]}>{formatUsd(holding.referenceValueUsd)}</Text>
                    </View>
                  ) : null}
                  {holding.executableValueUsd !== null ? (
                    <View style={styles.detailRow}>
                      <Text style={Typography.label}>Quote USD value</Text>
                      <Text style={[Typography.bodyStrong, TabularNums]}>{formatUsd(holding.executableValueUsd)}</Text>
                    </View>
                  ) : null}
                  {holding.routeLabels.length > 0 ? (
                    <View style={styles.detailRow}>
                      <Text style={Typography.label}>Route</Text>
                      <Text style={Typography.bodyStrong} numberOfLines={1}>
                        {holding.routeLabels.join(' → ')}
                      </Text>
                    </View>
                  ) : null}
                  <View style={styles.detailRow}>
                    <Text style={Typography.label}>Token mint</Text>
                    <Text style={[Typography.bodyStrong, TabularNums]}>{formatShortAddress(holding.mint, 6)}</Text>
                  </View>
                  {holding.pinnedPool ? (
                    <>
                      <View style={styles.detailRow}>
                        <Text style={Typography.label}>Pool</Text>
                        <Text style={Typography.bodyStrong} numberOfLines={1}>
                          {holding.pinnedPool.poolName || formatShortAddress(holding.pinnedPool.poolAddress)}
                        </Text>
                      </View>
                      <View style={styles.detailRow}>
                        <Text style={Typography.label}>Baseline reserve</Text>
                        <Text style={[Typography.bodyStrong, TabularNums]}>
                          {formatUsd(holding.pinnedPool.baselineReserveUsd)}
                        </Text>
                      </View>
                      <View style={styles.detailRow}>
                        <Text style={Typography.label}>Last checked</Text>
                        <Text style={[Typography.label, TabularNums, { color: Palette.textPrimary }]}>
                          {formatTimestamp(holding.pinnedPool.lastCheckedAt)}
                        </Text>
                      </View>
                    </>
                  ) : null}

                  {holding.reserveHistory.length > 0 ? (
                    <View style={styles.historyBlock}>
                      <Text style={[Typography.label, styles.historyHeading]}>Recent reserve snapshots</Text>
                      {holding.reserveHistory
                        .slice(-5)
                        .reverse()
                        .map((snap, idx, arr) => (
                          <View
                            key={`${snap.capturedAt}-${idx}`}
                            style={[styles.historyRow, idx < arr.length - 1 && styles.historyRowDivider]}
                          >
                            <Text style={[Typography.label, TabularNums]}>{formatTimestamp(snap.capturedAt)}</Text>
                            <Text style={[Typography.bodyStrong, TabularNums]}>{formatUsd(snap.reserveUsd)}</Text>
                          </View>
                        ))}
                    </View>
                  ) : null}
                </View>
              </NeuDisclosure>
            </NeuSurface>

            <CoinGeckoAttribution compact />
          </NeuStateReveal>
        )}
      </ScrollView>

      {/* Sticky Bottom Luminous Pill CTA */}
      {holding ? (
        <View style={styles.stickyFooter}>
          {isDemoView ? (
            <View style={styles.demoFooter}>
              <Text style={Typography.label}>Demo preview (read-only)</Text>
              {!account ? (
                <NeuButton
                  variant="primary"
                  label="Connect Wallet"
                  onPress={() => void handleConnectWallet()}
                  style={styles.fullWidthBtn}
                />
              ) : null}
            </View>
          ) : isWalletMismatch ? (
            <View style={styles.demoFooter}>
              <Text style={[Typography.label, styles.centerText]}>
                Alert for wallet {formatShortAddress(requestedWallet, 4)} (read-only) — switch wallets to exit
              </Text>
            </View>
          ) : !account ? (
            <NeuButton variant="primary" label="Connect Wallet to Exit" onPress={() => void handleConnectWallet()} />
          ) : BigInt(holding.spendableRaw || '0') === 0n ? (
            <Text style={[Typography.body, styles.centerText]}>
              {holding.statusReason || `No spendable ${holding.symbol} in this wallet.`}
            </Text>
          ) : (
            <View style={{ gap: 6 }}>
              {isPartialAtaExit ? (
                <Text style={[Typography.caption, styles.centerText]}>
                  Only your primary token account ({formatTokenAmount(holding.spendableUi, holding.symbol)}) is routable
                  in this swap.
                </Text>
              ) : null}
              <NeuButton
                variant="primary"
                disabled={!canExit}
                label={
                  canExit
                    ? isPartialAtaExit
                      ? `Exit ${formatTokenAmount(holding.spendableUi, holding.symbol)} → ${holding.outputSymbol}`
                      : `Exit 100% ${holding.symbol} → ${holding.outputSymbol}`
                    : isQuoteExpired
                      ? 'Quote Expired — Tap Refresh'
                      : holding.statusReason || 'Quote Unavailable'
                }
                onPress={openConfirmModal}
                testID="open-exit-confirm"
              />
            </View>
          )}
        </View>
      ) : null}

      {/* Pre-Sign Confirmation Sheet */}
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
            <Text style={Typography.title}>Confirm Exit</Text>

            {reviewedQuote ? (
              <NeuSurface depth="inset" radius={Radii.lg} style={styles.modalSummaryCard}>
                <View style={styles.modalDetailRow}>
                  <Text style={Typography.body}>Selling</Text>
                  <Text style={[Typography.subtitle, TabularNums]}>
                    {formatTokenAmount(reviewedQuote.spendableUi, reviewedQuote.symbol)}
                  </Text>
                </View>
                <View style={styles.hairlineDivider} />
                <View style={styles.modalDetailRow}>
                  <Text style={Typography.body}>Estimated</Text>
                  <Text style={[Typography.subtitle, TabularNums]}>
                    {formatTokenAmount(reviewedQuote.executableOutUi, reviewedQuote.outputSymbol)}
                  </Text>
                </View>
                <View style={styles.hairlineDivider} />
                <View style={styles.modalDetailRow}>
                  <Text style={Typography.body}>Minimum</Text>
                  <Text style={[Typography.subtitle, TabularNums]}>
                    {formatExactRawTokenAmount(
                      reviewedQuote.minOutRaw,
                      getOutputMintDecimals(reviewedQuote.outputSymbol),
                      reviewedQuote.outputSymbol,
                    )}
                  </Text>
                </View>
                <View style={styles.hairlineDivider} />
                <View style={styles.modalDetailRow}>
                  <Text style={Typography.body}>Fees</Text>
                  <Text style={[Typography.bodyStrong, TabularNums]}>0% app · base + ≤ 0.001 SOL</Text>
                </View>
              </NeuSurface>
            ) : null}

            <Text style={Typography.label}>Simulated before signing. Fails safely if payout drops below minimum.</Text>

            {isReviewedExpired ? (
              <NeuBanner tone="error">
                <Text style={[Typography.bodyStrong, { color: Palette.textPrimary }]}>
                  Quote expired. Close and refresh first.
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
      <NeuToast message={toast?.message ?? null} tone={toast?.tone} onDismiss={() => setToast(null)} />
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
    paddingTop: Spacing.sm,
    paddingBottom: Spacing.lg,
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
  tokenIdentity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    flex: 1,
    minWidth: 0,
  },
  tokenTitleWrap: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  symbolRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
  },
  heroCenter: {
    alignItems: 'center',
    paddingVertical: Spacing.sm,
    gap: Spacing.sm,
  },
  heroNumber: {
    textAlign: 'center',
  },
  heroPill: {
    alignSelf: 'center',
  },
  meterBlock: {
    width: '100%',
    paddingTop: Spacing.sm,
    gap: Spacing.sm,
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
  hairlineDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: Palette.hairline,
  },
  poolCard: {
    padding: Spacing.screen,
    gap: Spacing.base,
  },
  poolHeaderCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  watchToggle: {
    flexShrink: 0,
  },
  reserveStatCol: {
    gap: 2,
  },
  detailsCard: {
    paddingHorizontal: Spacing.base,
    paddingVertical: Spacing.xs,
  },
  detailsList: {
    gap: Spacing.md,
    paddingBottom: Spacing.md,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
  },
  historyBlock: {
    paddingTop: Spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Palette.hairline,
    gap: Spacing.xs,
  },
  historyHeading: {
    marginBottom: Spacing.xs,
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
  stickyFooter: {
    paddingHorizontal: Spacing.screen,
    paddingTop: Spacing.md,
    paddingBottom: Spacing.base,
    backgroundColor: Palette.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Palette.hairline,
  },
  demoFooter: {
    gap: Spacing.sm,
    alignItems: 'center',
  },
  fullWidthBtn: {
    width: '100%',
  },
  centerText: {
    textAlign: 'center',
    paddingVertical: Spacing.sm,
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
    width: 40,
    height: 4,
    borderRadius: Radii.pill,
    backgroundColor: Palette.borderStrong,
    alignSelf: 'center',
    marginBottom: Spacing.xs,
  },
  modalSummaryCard: {
    padding: Spacing.base,
    gap: Spacing.md,
  },
  modalDetailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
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
