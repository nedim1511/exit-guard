import { SeekerConnectError } from '@solana-mobile/seeker-connect-react-native'
import { useQuery } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import React, { useEffect, useMemo, useState } from 'react'
import { Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { CoinGeckoAttribution } from '@/components/coingecko-attribution'
import { useExitGuards } from '@/components/exitguards-provider'
import { OnboardingFlow } from '@/components/onboarding-flow'
import { useSeekerWallet } from '@/components/seeker-wallet-provider'
import { AppConfig, SAMPLE_DEEP_LINK_MINT, SAMPLE_DEMO_WALLET } from '@/constants/app-config'
import { fetchDemoScan, fetchWalletScan } from '@/lib/api'
import { formatExactRawTokenAmount, formatShortAddress, formatTokenAmount, formatUsd } from '@/lib/format'
import { getOutputMintDecimals, type HoldingQuoteStatus, type ScannedHolding } from '@/lib/types'
import {
  AmbientGlow,
  BrandLogo,
  GlowTone,
  NeuBanner,
  NeuButton,
  NeuDisclosure,
  NeuIcon,
  NeuInput,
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
} from '@/theme/neu'
import { Palette, Radii, Spacing, TabularNums, TouchTarget, Typography } from '@/theme/tokens'

const ALLOW_URL_SWITCH = __DEV__ || process.env.EXPO_PUBLIC_ALLOW_URL_SWITCH === 'true'
const OUTPUT_OPTIONS = ['USDC', 'SOL', 'SKR'] as const

const STATUS_LABELS: Record<Exclude<HoldingQuoteStatus, 'executable'>, string> = {
  no_route: 'No route',
  no_balance: 'No balance',
  already_in_output: 'Same token',
  missing_reference_price: 'No spot price',
  provider_unavailable: 'Unavailable',
  quote_expired: 'Expired',
  frozen: 'Frozen',
}

function getGapMeta(
  status: HoldingQuoteStatus,
  exitGapPct: number | null,
): { label: string; tone: StatusTone; barColor: string; keptRatio: number } {
  if (status !== 'executable') {
    return {
      label: STATUS_LABELS[status],
      tone: status === 'quote_expired' ? 'warn' : 'neutral',
      barColor: Palette.textMuted,
      keptRatio: 0,
    }
  }
  if (exitGapPct === null) {
    return { label: 'Ready', tone: 'good', barColor: Palette.accent, keptRatio: 1 }
  }
  const keptRatio = Math.max(0.06, Math.min(1, (100 - exitGapPct) / 100))
  if (exitGapPct >= 15) {
    return { label: `-${exitGapPct.toFixed(1)}% loss`, tone: 'danger', barColor: Palette.error, keptRatio }
  }
  if (exitGapPct >= 5) {
    return { label: `-${exitGapPct.toFixed(1)}% loss`, tone: 'warn', barColor: Palette.warning, keptRatio }
  }
  if (exitGapPct >= 0.1) {
    return { label: `-${exitGapPct.toFixed(1)}%`, tone: 'good', barColor: Palette.accent, keptRatio }
  }
  if (exitGapPct <= -0.1) {
    return { label: `+${Math.abs(exitGapPct).toFixed(1)}%`, tone: 'good', barColor: Palette.accent, keptRatio: 1 }
  }
  return { label: '0.0%', tone: 'good', barColor: Palette.accent, keptRatio: 1 }
}

function HoldingsSkeleton() {
  return (
    <View style={styles.skeletonWrap} accessibilityLabel="Loading holdings">
      <View style={styles.heroCenter}>
        <NeuSkeleton width={132} height={16} radius={6} />
        <NeuSkeleton width={210} height={46} radius={12} />
        <NeuSkeleton width={170} height={20} radius={8} />
      </View>

      <View style={styles.statGrid}>
        <NeuSurface depth="raised" style={styles.statTile}>
          <NeuSkeleton width={82} height={24} radius={6} />
          <NeuSkeleton width={76} height={14} radius={5} />
        </NeuSurface>
        <NeuSurface depth="raised" style={styles.statTile}>
          <NeuSkeleton width={92} height={24} radius={6} />
          <NeuSkeleton width={76} height={14} radius={5} />
        </NeuSurface>
      </View>

      <NeuSurface depth="raised" style={styles.holdingsSheet}>
        {[0, 1].map((idx) => (
          <View key={idx} style={[styles.holdingRow, idx === 0 && styles.holdingRowDivider]}>
            <View style={styles.holdingTopRow}>
              <View style={styles.tokenIdentity}>
                <NeuSkeleton width={44} height={44} radius={22} />
                <View style={styles.tokenTextCol}>
                  <NeuSkeleton width={74} height={20} radius={6} />
                  <NeuSkeleton width={52} height={14} radius={5} />
                </View>
              </View>
              <View style={styles.exitValueCol}>
                <NeuSkeleton width={108} height={20} radius={6} />
                <NeuSkeleton width={74} height={16} radius={6} />
              </View>
            </View>
            <NeuSkeleton width="100%" height={4} radius={2} />
          </View>
        ))}
      </NeuSurface>
    </View>
  )
}

export default function HomeScreen() {
  const router = useRouter()
  const { account, isRestoring, connect, disconnect } = useSeekerWallet()
  const {
    apiBaseUrl,
    setApiBaseUrl,
    outputMint,
    setOutputMint,
    demoMode,
    setDemoMode,
    isHydrating,
    onboardingCompleted,
    completeOnboarding,
    sessionToken,
    isSessionVerified,
    isSigningSession,
    signSession,
    clearSession,
    refreshPushSetup,
    triggerLocalTestAlert,
  } = useExitGuards()

  const [nowMs, setNowMs] = useState(() => Date.now())
  const [toast, setToast] = useState<{ message: string; tone: 'info' | 'warning' | 'error' } | null>(null)
  const [showWalletMenu, setShowWalletMenu] = useState(false)
  const [showDevTools, setShowDevTools] = useState(false)
  const [draftApiUrl, setDraftApiUrl] = useState(apiBaseUrl)

  const needsWalletVerify = Boolean(account && !isSessionVerified && !demoMode)
  const isPortfolioView = Boolean((account && isSessionVerified) || demoMode)
  const activeWalletScope = demoMode ? 'demo' : (account?.address ?? 'none')

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 5000)
    return () => clearInterval(id)
  }, [])

  const scanQuery = useQuery({
    queryKey: ['scan', apiBaseUrl, activeWalletScope, outputMint],
    enabled: !isHydrating && !isRestoring && onboardingCompleted && isPortfolioView,
    // Keep placeholder data ONLY across output-currency switches for the exact same wallet & origin
    placeholderData: (prev, prevQuery) => {
      if (!prev || !prevQuery) return undefined
      const key = prevQuery.queryKey
      return key[1] === apiBaseUrl && key[2] === activeWalletScope ? prev : undefined
    },
    queryFn: async () => {
      if (demoMode || !account) {
        return fetchDemoScan(apiBaseUrl, outputMint)
      }
      return fetchWalletScan(apiBaseUrl, account.address, outputMint, sessionToken)
    },
    retry: 1,
  })

  const showToast = (message: string, tone: 'info' | 'warning' | 'error' = 'info') => {
    setToast({ message, tone })
  }

  const handleConnect = async () => {
    try {
      await connect()
      setDemoMode(false)
    } catch (err) {
      if (err instanceof SeekerConnectError && err.code === 'cancelled') {
        return
      }
      showToast(err instanceof Error ? err.message : 'Wallet connection failed', 'error')
    }
  }

  const handleDisconnect = async () => {
    setShowWalletMenu(false)
    try {
      await clearSession()
    } catch {
      // Best-effort session cleanup
    }
    try {
      await disconnect()
    } catch (err) {
      if (!(err instanceof SeekerConnectError && err.code === 'cancelled')) {
        showToast(err instanceof Error ? err.message : 'Wallet disconnect failed', 'error')
      }
    } finally {
      setDemoMode(false)
    }
  }

  const handleSignSession = async () => {
    try {
      await signSession()
      showToast('Wallet verified')
    } catch (err) {
      if (err instanceof SeekerConnectError && err.code === 'cancelled') {
        return
      }
      showToast(err instanceof Error ? err.message : 'Signature failed', 'error')
    }
  }

  const handleTestAlert = async () => {
    const firstHolding = scanQuery.data?.holdings?.[0]
    const useDemoTarget = Boolean(scanQuery.data?.isDemo || !account || (scanQuery.data?.holdings?.length ?? 0) === 0)
    const targetMint = firstHolding?.mint || SAMPLE_DEEP_LINK_MINT
    const targetWallet = useDemoTarget
      ? scanQuery.data?.isDemo
        ? scanQuery.data.walletPubkey
        : SAMPLE_DEMO_WALLET
      : account?.address
    try {
      await triggerLocalTestAlert({
        mint: targetMint,
        symbol: firstHolding?.symbol,
        isDemo: useDemoTarget,
        wallet: targetWallet,
        delaySeconds: 5,
      })
      showToast('Alert scheduled (~5s) — minimize or lock screen to preview')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not schedule alert', 'error')
    }
  }

  const holdings = useMemo(() => scanQuery.data?.holdings ?? [], [scanQuery.data?.holdings])
  const isShowingDemo = demoMode || !account
  const activeOutputSymbol = scanQuery.data?.outputSymbol ?? outputMint
  const outputPriceUsd = scanQuery.data?.outputPriceUsd ?? (activeOutputSymbol === 'USDC' ? 1 : null)

  const summary = useMemo(() => {
    let realOutUi = 0
    let comparableRealUsd = 0
    let comparablePaperUsd = 0
    let comparableCount = 0
    let quotedCount = 0
    let unquotedCount = 0
    let hasExecutable = false

    for (const h of holdings) {
      const hasOut = h.executableOutUi !== null && Number.isFinite(h.executableOutUi)
      if (hasOut) {
        realOutUi += h.executableOutUi!
        hasExecutable = true
        quotedCount += 1
      } else {
        unquotedCount += 1
      }

      // Only compute comparative USD gap / kept % over holdings that have BOTH
      // a valid paper valuation AND a valid executable USD valuation.
      if (
        h.referenceValueUsd !== null &&
        Number.isFinite(h.referenceValueUsd) &&
        h.executableValueUsd !== null &&
        Number.isFinite(h.executableValueUsd)
      ) {
        comparablePaperUsd += h.referenceValueUsd
        comparableRealUsd += h.executableValueUsd
        comparableCount += 1
      }
    }

    const hasComparable = comparableCount > 0 && comparablePaperUsd > 0
    const deltaUsd = hasComparable ? comparableRealUsd - comparablePaperUsd : null
    const deltaOutUi = deltaUsd !== null && outputPriceUsd && outputPriceUsd > 0 ? deltaUsd / outputPriceUsd : null
    const gapPct = hasComparable ? ((comparablePaperUsd - comparableRealUsd) / comparablePaperUsd) * 100 : null
    const keptPct = gapPct !== null ? Math.max(0, 100 - gapPct) : null

    return {
      realUsd: comparableRealUsd,
      realOutUi,
      paperUsd: comparablePaperUsd,
      deltaUsd,
      deltaOutUi,
      gapPct,
      keptPct,
      hasExecutable,
      hasComparable,
      comparableCount,
      quotedCount,
      unquotedCount,
    }
  }, [holdings, outputPriceUsd])

  const glowTone: GlowTone =
    summary.gapPct !== null && summary.gapPct >= 15
      ? 'danger'
      : summary.gapPct !== null && summary.gapPct >= 5
        ? 'warning'
        : 'emerald'

  const summaryAccentColor =
    glowTone === 'danger' ? Palette.error : glowTone === 'warning' ? Palette.warning : Palette.accent

  const renderWalletMenuModal = () => (
    <Modal
      visible={showWalletMenu}
      transparent
      animationType="slide"
      statusBarTranslucent
      onRequestClose={() => setShowWalletMenu(false)}
    >
      <View style={styles.modalOverlay}>
        <Pressable style={styles.modalBackdropTap} onPress={() => setShowWalletMenu(false)} />
        <NeuSurface depth="raised" radius={Radii.sheet} style={styles.walletSheet}>
          <View style={styles.sheetHandle} />

          <View style={styles.walletSheetHeader}>
            <View style={styles.walletSheetTitleCol}>
              <Text style={Typography.title}>Wallet</Text>
              {account ? (
                <Text style={[Typography.label, TabularNums]}>{formatShortAddress(account.address, 8)}</Text>
              ) : null}
            </View>
            <StatusPill
              label={isSessionVerified ? 'Verified' : 'Unverified'}
              tone={isSessionVerified ? 'good' : 'warn'}
              size="md"
            />
          </View>

          <View style={styles.sheetActions}>
            {isSessionVerified ? (
              <NeuButton
                variant="secondary"
                label={demoMode ? 'Back to My Wallet' : 'Preview Demo Wallet'}
                onPress={() => {
                  setShowWalletMenu(false)
                  setDemoMode(!demoMode)
                }}
                testID="toggle-demo-mode"
              />
            ) : null}

            <NeuButton
              variant="secondary"
              label="Disconnect Wallet"
              textStyle={{ color: Palette.error }}
              onPress={() => void handleDisconnect()}
              testID="disconnect-button"
            />
          </View>
        </NeuSurface>
      </View>
    </Modal>
  )

  // 1. Calm dark canvas while hydrating storage or restoring cached wallet authorization
  if (isHydrating || isRestoring) {
    return <SafeAreaView style={styles.safeArea} edges={['top', 'bottom', 'left', 'right']} />
  }

  // 2. Step-by-step first-time onboarding
  if (!onboardingCompleted) {
    return <OnboardingFlow onEnableNotifications={refreshPushSetup} onComplete={completeOnboarding} />
  }

  // 3. Full-screen Wallet Verification gate (connected, not yet signed)
  if (needsWalletVerify && account) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom', 'left', 'right']} testID="verify-wallet-screen">
        <AmbientGlow tone="emerald" />

        <View style={styles.verifyContainer}>
          <View style={styles.headerRow}>
            <View style={styles.brandRow}>
              <BrandLogo size={30} />
              <Text style={Typography.title}>Exit Guards</Text>
            </View>

            <Pressable
              style={styles.walletPillBtn}
              onPress={() => {
                triggerLightHaptic()
                setShowWalletMenu(true)
              }}
              accessibilityRole="button"
              testID="wallet-menu-button"
            >
              <View style={[styles.walletDot, { backgroundColor: Palette.warning }]} />
              <Text style={[Typography.label, TabularNums, { color: Palette.textPrimary }]}>
                {formatShortAddress(account.address, 4)}
              </Text>
              <NeuIcon name="chevron-down" color={Palette.textSecondary} size={11} />
            </Pressable>
          </View>

          <View style={styles.verifyHero}>
            <BrandLogo size={58} framed />
            <Text style={[Typography.heading, styles.centerText]}>Verify your wallet</Text>
            <Text style={[Typography.body, styles.verifySubtitle]}>
              Sign a quick message to verify wallet ownership and enable pool liquidity alerts. No transaction is sent.
            </Text>
          </View>

          <View style={styles.verifyFooter}>
            <NeuButton
              variant="primary"
              label="Sign to Verify"
              loading={isSigningSession}
              onPress={() => void handleSignSession()}
              testID="sign-session-button"
            />
            <Text style={[Typography.label, styles.centerText]}>0 SOL fee · Free off-chain signature</Text>
          </View>
        </View>

        {renderWalletMenuModal()}
        <NeuToast message={toast?.message ?? null} tone={toast?.tone} onDismiss={() => setToast(null)} />
      </SafeAreaView>
    )
  }

  // 4. Clean 2-option Intro screen before connecting or opening Demo
  if (!isPortfolioView) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom', 'left', 'right']} testID="intro-screen">
        <AmbientGlow tone="emerald" />

        <View style={styles.introContainer}>
          <View style={styles.introHero}>
            <BrandLogo size={68} framed />
            <Text style={[Typography.display, styles.introTitle]}>Exit Guards</Text>
            <Text style={[Typography.body, styles.introSubtitle]}>
              See what your Solana tokens really pay when you sell 100% — and get alerted before pool liquidity drains.
            </Text>
          </View>

          <View style={styles.introFooter}>
            <NeuButton
              variant="primary"
              label="Connect Wallet"
              onPress={() => void handleConnect()}
              testID="connect-wallet-button"
            />

            <NeuButton
              variant="secondary"
              label="View Demo"
              onPress={() => setDemoMode(true)}
              testID="view-demo-button"
            />

            <CoinGeckoAttribution compact />
          </View>
        </View>

        <NeuToast message={toast?.message ?? null} tone={toast?.tone} onDismiss={() => setToast(null)} />
      </SafeAreaView>
    )
  }

  const isSwitchingCurrency = scanQuery.isFetching && scanQuery.data?.outputSymbol !== outputMint

  // 5. Portfolio Dashboard (Demo or Verified Connected Wallet)
  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom', 'left', 'right']}>
      <AmbientGlow tone={glowTone} />

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            tintColor={Palette.accent}
            colors={[Palette.accent]}
            progressBackgroundColor={Palette.surfaceElevated}
            refreshing={scanQuery.isRefetching && !isSwitchingCurrency}
            onRefresh={() => {
              void scanQuery.refetch()
            }}
          />
        }
      >
        {/* Vertically Aligned Brand Header */}
        <View style={styles.headerRow}>
          <View style={styles.brandRow}>
            <BrandLogo size={30} />
            <Text style={Typography.title}>Exit Guards</Text>
            {isShowingDemo ? <StatusPill label="DEMO" tone="accent" /> : null}
          </View>

          {account ? (
            <Pressable
              style={styles.walletPillBtn}
              onPress={() => {
                triggerLightHaptic()
                setShowWalletMenu(true)
              }}
              accessibilityRole="button"
              testID="wallet-menu-button"
            >
              <View style={[styles.walletDot, { backgroundColor: Palette.accent }]} />
              <Text style={[Typography.label, TabularNums, { color: Palette.textPrimary }]}>
                {formatShortAddress(account.address, 4)}
              </Text>
              <NeuIcon name="chevron-down" color={Palette.textSecondary} size={11} />
            </Pressable>
          ) : (
            <Pressable
              style={styles.topPillBtn}
              onPress={() => {
                triggerLightHaptic()
                setDemoMode(false)
              }}
              accessibilityRole="button"
              testID="exit-demo-button"
            >
              <Text style={[Typography.label, { color: Palette.textPrimary }]}>Exit Demo</Text>
            </Pressable>
          )}
        </View>

        {/* Top-Level Output Currency Selector (controls the entire screen) */}
        <View style={styles.currencyBarRow}>
          <Text style={Typography.label}>Exit to</Text>
          <NeuSegmentedControl
            options={OUTPUT_OPTIONS}
            value={outputMint}
            onChange={setOutputMint}
            accessibilityLabel="Output token"
          />
        </View>

        {/* Hero + Stats + Holdings */}
        {scanQuery.isLoading ? (
          <HoldingsSkeleton />
        ) : scanQuery.error ? (
          <NeuBanner
            tone="error"
            action={
              <NeuButton
                variant="secondary"
                label="Retry"
                onPress={() => void scanQuery.refetch()}
                style={styles.retryBtn}
              />
            }
          >
            <Text style={[Typography.body, { color: Palette.textPrimary }]}>
              {scanQuery.error instanceof Error ? scanQuery.error.message : 'Could not load tokens'}
            </Text>
          </NeuBanner>
        ) : (
          <NeuStateReveal style={[styles.mainStack, isSwitchingCurrency && styles.switchingOpacity]}>
            {/* Hero Focal Figure in Selected Currency */}
            <View style={styles.heroCenter}>
              <Text style={Typography.body}>
                {isSwitchingCurrency
                  ? `Quoting in ${outputMint}…`
                  : isShowingDemo
                    ? 'Demo real exit value'
                    : 'Your real exit value'}
              </Text>
              <Text style={[Typography.hero, TabularNums, styles.heroNumber]} adjustsFontSizeToFit numberOfLines={1}>
                {summary.hasExecutable
                  ? formatTokenAmount(summary.realOutUi, activeOutputSymbol)
                  : holdings.length > 0
                    ? '—'
                    : `0 ${activeOutputSymbol}`}
              </Text>

              {summary.hasExecutable &&
              summary.hasComparable &&
              summary.gapPct !== null &&
              summary.deltaUsd !== null ? (
                <Text style={[Typography.bodyStrong, TabularNums, { color: summaryAccentColor }]}>
                  {summary.deltaUsd <= -0.01
                    ? `${formatUsd(summary.realUsd)} · -${summary.gapPct.toFixed(1)}% vs paper`
                    : summary.deltaUsd >= 0.01
                      ? `${formatUsd(summary.realUsd)} · +${Math.abs(summary.gapPct).toFixed(1)}% vs paper`
                      : `${formatUsd(summary.realUsd)} · Matches paper value`}
                </Text>
              ) : (
                <Text style={Typography.label}>
                  {summary.hasExecutable && !summary.hasComparable
                    ? 'Spot price unavailable for comparison'
                    : holdings.length > 0
                      ? 'Quotes unavailable'
                      : account
                        ? formatShortAddress(account.address, 6)
                        : 'Read-only preview'}
                </Text>
              )}

              {holdings.length > 0 &&
              (summary.unquotedCount > 0 ||
                (scanQuery.data && scanQuery.data.totalSplHoldings > scanQuery.data.returnedCount)) ? (
                <Text style={Typography.caption}>
                  {summary.unquotedCount > 0
                    ? `${summary.quotedCount} of ${holdings.length} tokens quoted`
                    : `Showing top ${scanQuery.data?.returnedCount} of ${scanQuery.data?.totalSplHoldings} tokens`}
                </Text>
              ) : null}
            </View>

            {/* Only show Connect Wallet CTA when in Demo mode & disconnected */}
            {!account ? (
              <NeuButton
                variant="primary"
                label="Connect Wallet"
                onPress={() => void handleConnect()}
                testID="connect-wallet-button"
              />
            ) : null}

            {/* Two-Tile Key Metrics Row (in Selected Currency) */}
            {holdings.length > 0 && summary.hasExecutable && summary.hasComparable ? (
              <View style={styles.statGrid}>
                <NeuSurface depth="raised" radius={Radii.lg} style={styles.statTile}>
                  <Text style={[Typography.title, TabularNums, { color: summaryAccentColor }]}>
                    {summary.keptPct !== null ? `${summary.keptPct.toFixed(1)}%` : '—'}
                  </Text>
                  <Text style={Typography.label}>Value kept on exit</Text>
                </NeuSurface>

                <NeuSurface depth="raised" radius={Radii.lg} style={styles.statTile}>
                  <Text style={[Typography.title, TabularNums]} numberOfLines={1} adjustsFontSizeToFit>
                    {summary.deltaOutUi !== null
                      ? `${summary.deltaOutUi < 0 ? '-' : summary.deltaOutUi > 0 ? '+' : ''}${formatTokenAmount(Math.abs(summary.deltaOutUi), activeOutputSymbol)}`
                      : formatUsd(summary.deltaUsd)}
                  </Text>
                  <Text style={Typography.label}>Price impact</Text>
                </NeuSurface>
              </View>
            ) : null}

            {/* Holdings List Panel */}
            <Text style={Typography.title}>{isShowingDemo ? 'Demo Holdings' : 'Your Holdings'}</Text>

            {holdings.length === 0 ? (
              <NeuSurface depth="raised" style={styles.emptyCard}>
                <Text style={Typography.title}>
                  {scanQuery.data?.alreadyInOutputCount ? `Already in ${activeOutputSymbol}` : 'No tokens found'}
                </Text>
                <Text style={Typography.body}>
                  {scanQuery.data?.alreadyInOutputCount
                    ? `This wallet's SPL tokens are already held in ${activeOutputSymbol}. Switch the output currency above to quote them.`
                    : 'This wallet holds no SPL tokens. Preview the demo wallet to see real exit quotes.'}
                </Text>
                <NeuButton
                  variant="primary"
                  label="View Demo"
                  onPress={() => setDemoMode(true)}
                  testID="open-demo-preview"
                />
              </NeuSurface>
            ) : (
              <NeuSurface depth="raised" radius={Radii.lg} style={styles.holdingsSheet}>
                {holdings.map((item: ScannedHolding, index: number) => {
                  const isExpired =
                    Boolean(item.minOutRaw && BigInt(item.minOutRaw) > 0n && item.quoteExpiresAt) &&
                    nowMs >= new Date(item.quoteExpiresAt!).getTime()
                  const effectiveStatus: HoldingQuoteStatus = isExpired ? 'quote_expired' : item.status
                  const meta = getGapMeta(effectiveStatus, item.exitGapPct)
                  const outDecimals = getOutputMintDecimals(item.outputSymbol)
                  const minDisplay = item.minOutRaw
                    ? formatExactRawTokenAmount(item.minOutRaw, outDecimals, item.outputSymbol)
                    : item.minOutUi !== null && item.minOutUi !== undefined
                      ? formatTokenAmount(item.minOutUi, item.outputSymbol)
                      : '—'

                  const itemOutputPrice =
                    item.executableOutUi && item.executableOutUi > 0 && item.executableValueUsd
                      ? item.executableValueUsd / item.executableOutUi
                      : outputPriceUsd

                  const paperDisplay =
                    item.referenceValueUsd !== null && itemOutputPrice && itemOutputPrice > 0
                      ? formatTokenAmount(item.referenceValueUsd / itemOutputPrice, item.outputSymbol)
                      : formatUsd(item.referenceValueUsd)

                  return (
                    <Pressable
                      key={item.mint}
                      style={({ pressed }) => [
                        styles.holdingRow,
                        index < holdings.length - 1 && styles.holdingRowDivider,
                        pressed && styles.holdingRowPressed,
                      ]}
                      onPress={() => {
                        triggerLightHaptic()
                        router.push({
                          pathname: '/holding/[mint]',
                          params: {
                            mint: item.mint,
                            isDemo: scanQuery.data?.isDemo ? '1' : '0',
                            wallet: scanQuery.data?.walletPubkey ?? '',
                          },
                        })
                      }}
                    >
                      <View style={styles.holdingTopRow}>
                        <View style={styles.tokenIdentity}>
                          <TokenAvatar symbol={item.symbol} imageUrl={item.imageUrl} size={44} />
                          <View style={styles.tokenTextCol}>
                            <Text style={styles.tokenSymbol} numberOfLines={1}>
                              {item.symbol}
                            </Text>
                            <Text style={[Typography.label, TabularNums]} numberOfLines={1}>
                              {formatTokenAmount(item.spendableUi)}
                            </Text>
                          </View>
                        </View>

                        <View style={styles.exitValueCol}>
                          <Text style={[styles.exitAmountText, TabularNums]} numberOfLines={1}>
                            {item.executableOutUi !== null
                              ? formatTokenAmount(item.executableOutUi, item.outputSymbol)
                              : '—'}
                          </Text>
                          <Text
                            style={[
                              styles.gapInlineText,
                              TabularNums,
                              {
                                color:
                                  meta.tone === 'danger'
                                    ? Palette.error
                                    : meta.tone === 'warn'
                                      ? Palette.warning
                                      : meta.tone === 'good'
                                        ? Palette.accent
                                        : Palette.textMuted,
                              },
                            ]}
                          >
                            {meta.label}
                          </Text>
                        </View>
                      </View>

                      {effectiveStatus === 'executable' ? (
                        <NeuProgressBar progress={meta.keptRatio} color={meta.barColor} height={4} />
                      ) : null}

                      <View style={styles.rowFooter}>
                        <View style={styles.inlinePair}>
                          <Text style={Typography.caption}>Paper</Text>
                          <Text style={[Typography.label, TabularNums, { color: Palette.textPrimary }]}>
                            {paperDisplay}
                          </Text>
                        </View>
                        <View style={styles.inlinePair}>
                          <Text style={Typography.caption}>Min</Text>
                          <Text style={[Typography.label, TabularNums, { color: Palette.textPrimary }]}>
                            {minDisplay}
                          </Text>
                        </View>
                      </View>

                      {isExpired ? (
                        <Text style={[Typography.caption, { color: Palette.warning }]}>
                          Quote expired — pull down to refresh
                        </Text>
                      ) : effectiveStatus !== 'executable' && item.statusReason ? (
                        <Text style={Typography.caption} numberOfLines={1}>
                          {item.statusReason}
                        </Text>
                      ) : null}
                    </Pressable>
                  )
                })}
              </NeuSurface>
            )}

            {/* Single Clean 5-Second Alert Preview */}
            <View style={styles.footerTools}>
              <NeuSurface depth="inset" radius={Radii.lg} style={styles.toolsCard}>
                <NeuButton
                  variant="secondary"
                  label="Test Alert"
                  onPress={() => void handleTestAlert()}
                  testID="send-local-alert-button"
                />
                <Text style={[Typography.caption, styles.centerText]}>
                  Schedules a local notification in ~5s (Android may defer delivery while idle).
                </Text>

                {ALLOW_URL_SWITCH ? (
                  <NeuDisclosure
                    title="Developer API endpoint"
                    expanded={showDevTools}
                    onToggle={() => {
                      setDraftApiUrl(apiBaseUrl)
                      setShowDevTools((v) => !v)
                    }}
                  >
                    <View style={styles.devEndpointBlock}>
                      <NeuInput
                        value={draftApiUrl}
                        onChangeText={setDraftApiUrl}
                        autoCapitalize="none"
                        autoCorrect={false}
                        placeholder="https://exitguards.com"
                      />
                      <View style={styles.presetRow}>
                        {AppConfig.apiPresets.map((preset) => (
                          <NeuButton
                            key={preset.url}
                            variant="secondary"
                            label={preset.label}
                            onPress={() => setDraftApiUrl(preset.url)}
                            style={styles.presetBtn}
                            textStyle={Typography.label}
                          />
                        ))}
                        <NeuButton
                          variant="primary"
                          label="Save"
                          onPress={async () => {
                            await setApiBaseUrl(draftApiUrl)
                            setShowDevTools(false)
                          }}
                          style={styles.presetBtn}
                        />
                      </View>
                    </View>
                  </NeuDisclosure>
                ) : null}
              </NeuSurface>

              <CoinGeckoAttribution />
            </View>
          </NeuStateReveal>
        )}
      </ScrollView>

      {renderWalletMenuModal()}
      <NeuToast message={toast?.message ?? null} tone={toast?.tone} onDismiss={() => setToast(null)} />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: Palette.surface,
  },
  introContainer: {
    flex: 1,
    paddingHorizontal: Spacing.screen,
    paddingTop: Spacing.xl,
    paddingBottom: Spacing.base,
    justifyContent: 'space-between',
  },
  introHero: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.base,
    paddingHorizontal: Spacing.sm,
  },
  introTitle: {
    textAlign: 'center',
    marginTop: Spacing.sm,
  },
  introSubtitle: {
    textAlign: 'center',
    maxWidth: 320,
  },
  introFooter: {
    gap: Spacing.md,
  },
  verifyContainer: {
    flex: 1,
    paddingHorizontal: Spacing.screen,
    paddingTop: Spacing.sm,
    paddingBottom: Spacing.lg,
    justifyContent: 'space-between',
  },
  verifyHero: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.base,
    paddingHorizontal: Spacing.sm,
  },
  verifySubtitle: {
    textAlign: 'center',
    maxWidth: 320,
  },
  verifyFooter: {
    gap: Spacing.md,
  },
  centerText: {
    textAlign: 'center',
  },
  scrollContent: {
    paddingHorizontal: Spacing.screen,
    paddingTop: Spacing.sm,
    paddingBottom: Spacing.xl,
    gap: Spacing.lg,
  },
  mainStack: {
    gap: Spacing.lg,
  },
  switchingOpacity: {
    opacity: 0.7,
  },
  skeletonWrap: {
    gap: Spacing.lg,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
    minHeight: TouchTarget.minHeight,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  walletPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: Radii.pill,
    backgroundColor: Palette.card,
    borderWidth: 1,
    borderColor: Palette.borderStrong,
  },
  walletDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  topPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: Radii.pill,
    backgroundColor: Palette.card,
    borderWidth: 1,
    borderColor: Palette.borderStrong,
  },
  currencyBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
  },
  devEndpointBlock: {
    paddingTop: Spacing.xs,
    gap: Spacing.sm,
  },
  presetRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  presetBtn: {
    flexGrow: 1,
  },
  heroCenter: {
    alignItems: 'center',
    paddingTop: Spacing.xs,
    gap: Spacing.xs,
  },
  heroNumber: {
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
  retryBtn: {
    alignSelf: 'flex-start',
  },
  emptyCard: {
    padding: Spacing.lg,
    gap: Spacing.base,
  },
  holdingsSheet: {
    overflow: 'hidden',
  },
  holdingRow: {
    paddingHorizontal: 18,
    paddingVertical: 18,
    gap: 12,
  },
  holdingRowDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Palette.hairline,
  },
  holdingRowPressed: {
    backgroundColor: Palette.cardPressed,
  },
  holdingTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
  },
  tokenIdentity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    flex: 1,
    minWidth: 0,
  },
  tokenTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  tokenSymbol: {
    fontSize: 18,
    lineHeight: 23,
    fontWeight: '700',
    letterSpacing: -0.2,
    color: Palette.textPrimary,
  },
  exitValueCol: {
    alignItems: 'flex-end',
    gap: 2,
    flexShrink: 0,
  },
  exitAmountText: {
    fontSize: 18,
    lineHeight: 23,
    fontWeight: '700',
    letterSpacing: -0.2,
    color: Palette.textPrimary,
  },
  gapInlineText: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '600',
  },
  rowFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
  },
  inlinePair: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  footerTools: {
    paddingTop: Spacing.xs,
    gap: Spacing.md,
  },
  toolsCard: {
    padding: Spacing.base,
    gap: Spacing.sm,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: Palette.scrim,
    justifyContent: 'flex-end',
  },
  modalBackdropTap: {
    flex: 1,
  },
  walletSheet: {
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    paddingHorizontal: Spacing.screen,
    paddingTop: Spacing.md,
    paddingBottom: Spacing.xl,
    gap: Spacing.lg,
  },
  sheetHandle: {
    width: 40,
    height: 4,
    borderRadius: Radii.pill,
    backgroundColor: Palette.borderStrong,
    alignSelf: 'center',
  },
  walletSheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
  },
  walletSheetTitleCol: {
    gap: 2,
  },
  sheetActions: {
    gap: Spacing.md,
  },
})
