import { SeekerConnectError } from '@solana-mobile/seeker-connect-react-native'
import { useQuery } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import React, { useEffect, useMemo, useState } from 'react'
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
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
  NeuInput,
  NeuProgressBar,
  NeuSegmentedControl,
  NeuSkeleton,
  NeuStateReveal,
  NeuSurface,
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
  const { account, connect, disconnect } = useSeekerWallet()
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
    replayOnboarding,
    isSessionVerified,
    isSigningSession,
    signSession,
    clearSession,
    pushStatusMessage,
    pushToken,
    refreshPushSetup,
    triggerLocalTestAlert,
    triggerRemoteTestAlert,
  } = useExitGuards()

  const [nowMs, setNowMs] = useState(() => Date.now())
  const [actionMsg, setActionMsg] = useState<string | null>(null)
  const [actionErr, setActionErr] = useState<string | null>(null)
  const [showTools, setShowTools] = useState(false)
  const [draftApiUrl, setDraftApiUrl] = useState(apiBaseUrl)

  const isPortfolioView = Boolean(account || demoMode)

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 5000)
    return () => clearInterval(id)
  }, [])

  const scanQuery = useQuery({
    queryKey: ['scan', apiBaseUrl, demoMode ? 'demo' : (account?.address ?? 'none'), outputMint],
    enabled: onboardingCompleted && isPortfolioView,
    queryFn: async () => {
      if (demoMode || !account) {
        return fetchDemoScan(apiBaseUrl, outputMint)
      }
      return fetchWalletScan(apiBaseUrl, account.address, outputMint)
    },
    retry: 1,
  })

  const handleConnect = async () => {
    setActionErr(null)
    setActionMsg(null)
    try {
      const connected = await connect()
      setDemoMode(false)
      setActionMsg(`Connected ${formatShortAddress(connected.address)}`)
    } catch (err) {
      if (err instanceof SeekerConnectError && err.code === 'cancelled') {
        return
      }
      setActionErr(err instanceof Error ? err.message : 'Wallet connection failed')
    }
  }

  const handleDisconnect = async () => {
    await clearSession()
    await disconnect()
    setDemoMode(false)
  }

  const handleSignSession = async () => {
    setActionErr(null)
    setActionMsg(null)
    try {
      const res = await signSession()
      setActionMsg(`Wallet verified (${formatShortAddress(res.walletPubkey)})`)
    } catch (err) {
      if (err instanceof SeekerConnectError && err.code === 'cancelled') {
        return
      }
      setActionErr(err instanceof Error ? err.message : 'Message signing failed')
    }
  }

  const handleLocalAlert = async () => {
    setActionErr(null)
    setActionMsg(null)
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
      })
      setActionMsg('Test alert sent. Tap the notification to open the quote.')
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Local alert failed')
    }
  }

  const handleRemoteAlert = async () => {
    setActionErr(null)
    setActionMsg(null)
    const firstHolding = scanQuery.data?.holdings?.[0]
    const targetMint = firstHolding?.mint || SAMPLE_DEEP_LINK_MINT
    try {
      const res = await triggerRemoteTestAlert(targetMint)
      if (res.sent) {
        setActionMsg(`Remote alert sent via ${res.provider.toUpperCase()}.`)
      } else {
        setActionErr(res.reason || 'Remote push was not delivered')
      }
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Remote push failed')
    }
  }

  const holdings = useMemo(() => scanQuery.data?.holdings ?? [], [scanQuery.data?.holdings])
  const isShowingDemo = demoMode || !account

  const summary = useMemo(() => {
    let realUsd = 0
    let paperUsd = 0
    let hasExecutable = false
    for (const h of holdings) {
      if (h.referenceValueUsd !== null && Number.isFinite(h.referenceValueUsd)) {
        paperUsd += h.referenceValueUsd
      }
      if (h.executableValueUsd !== null && Number.isFinite(h.executableValueUsd)) {
        realUsd += h.executableValueUsd
        hasExecutable = true
      }
    }
    const deltaUsd = realUsd - paperUsd
    const gapPct = paperUsd > 0 ? ((paperUsd - realUsd) / paperUsd) * 100 : null
    const keptPct = gapPct !== null ? Math.max(0, Math.min(100, 100 - gapPct)) : null
    return { realUsd, paperUsd, deltaUsd, gapPct, keptPct, hasExecutable }
  }, [holdings])

  const glowTone: GlowTone =
    summary.gapPct !== null && summary.gapPct >= 15
      ? 'danger'
      : summary.gapPct !== null && summary.gapPct >= 5
        ? 'warning'
        : 'emerald'

  const summaryAccentColor =
    glowTone === 'danger' ? Palette.error : glowTone === 'warning' ? Palette.warning : Palette.accent

  // 1. Calm dark canvas while hydrating AsyncStorage so onboarding never flashes on returning launches
  if (isHydrating) {
    return <SafeAreaView style={styles.safeArea} edges={['top', 'bottom', 'left', 'right']} />
  }

  // 2. Step-by-step first-time onboarding (asks for notifications on the final slide)
  if (!onboardingCompleted) {
    return <OnboardingFlow onEnableNotifications={refreshPushSetup} onComplete={completeOnboarding} />
  }

  // 3. Clean 2-option Intro screen before connecting or opening Demo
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
            {actionErr ? (
              <NeuBanner tone="error">
                <Text style={[Typography.bodyStrong, { color: Palette.textPrimary }]}>{actionErr}</Text>
              </NeuBanner>
            ) : null}

            <NeuButton
              variant="primary"
              label="Connect Wallet"
              onPress={() => void handleConnect()}
              testID="connect-wallet-button"
            />

            <NeuButton
              variant="secondary"
              label="View Demo"
              onPress={() => {
                setActionErr(null)
                setActionMsg(null)
                setDemoMode(true)
              }}
              testID="view-demo-button"
            />

            <CoinGeckoAttribution compact />
          </View>
        </View>
      </SafeAreaView>
    )
  }

  // 4. Portfolio Dashboard (Demo or Connected Wallet)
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
            refreshing={scanQuery.isRefetching}
            onRefresh={() => {
              void scanQuery.refetch()
            }}
          />
        }
      >
        {/* Clean Brand Header — Logo + "Exit Guards" on left, clean context action on right */}
        <View style={styles.headerRow}>
          <View style={styles.brandRow}>
            <BrandLogo size={30} />
            <Text style={Typography.title}>Exit Guards</Text>
            {isShowingDemo ? <StatusPill label="DEMO" tone="accent" /> : null}
          </View>

          {account ? (
            <StatusPill
              label={isSessionVerified ? 'Verified' : formatShortAddress(account.address, 4)}
              tone={isSessionVerified ? 'good' : 'warn'}
              size="md"
            />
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

        {actionMsg ? (
          <NeuBanner tone="info">
            <Text style={[Typography.bodyStrong, { color: Palette.textPrimary }]}>{actionMsg}</Text>
          </NeuBanner>
        ) : null}

        {actionErr ? (
          <NeuBanner tone="error">
            <Text style={[Typography.bodyStrong, { color: Palette.textPrimary }]}>{actionErr}</Text>
          </NeuBanner>
        ) : null}

        {/* Centered Portfolio Hero + Action Pills */}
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
          <NeuStateReveal style={styles.mainStack}>
            {/* Hero Focal Figure */}
            <View style={styles.heroCenter}>
              <Text style={Typography.body}>{isShowingDemo ? 'Demo real exit value' : 'Your real exit value'}</Text>
              <Text style={[Typography.hero, TabularNums, styles.heroNumber]} adjustsFontSizeToFit numberOfLines={1}>
                {summary.hasExecutable ? formatUsd(summary.realUsd) : '$0.00'}
              </Text>

              {summary.hasExecutable && summary.gapPct !== null ? (
                <Text style={[Typography.bodyStrong, TabularNums, { color: summaryAccentColor }]}>
                  {summary.deltaUsd <= -0.01
                    ? `-${formatUsd(Math.abs(summary.deltaUsd))} (-${summary.gapPct.toFixed(1)}%) vs paper`
                    : summary.deltaUsd >= 0.01
                      ? `+${formatUsd(summary.deltaUsd)} (+${Math.abs(summary.gapPct).toFixed(1)}%) vs paper`
                      : 'Matches paper value'}
                </Text>
              ) : (
                <Text style={Typography.label}>
                  {account ? formatShortAddress(account.address, 6) : 'Read-only preview'}
                </Text>
              )}
            </View>

            {/* Primary Pill Action Bar */}
            {account ? (
              <View style={styles.actionPillRow}>
                {!isSessionVerified ? (
                  <NeuButton
                    variant="primary"
                    label="Sign Session (0 SOL Fee)"
                    onPress={handleSignSession}
                    loading={isSigningSession}
                    style={styles.flexBtn}
                    testID="sign-session-button"
                  />
                ) : (
                  <NeuButton
                    variant="primary"
                    label={demoMode ? 'My Wallet' : 'View Demo'}
                    onPress={() => setDemoMode(!demoMode)}
                    style={styles.flexBtn}
                    testID="toggle-demo-mode"
                  />
                )}
                <NeuButton
                  variant="secondary"
                  label="Disconnect"
                  onPress={() => void handleDisconnect()}
                  testID="disconnect-button"
                />
              </View>
            ) : (
              <NeuButton
                variant="primary"
                label="Connect Wallet"
                onPress={() => void handleConnect()}
                testID="connect-wallet-button"
              />
            )}

            {/* Two-Tile Key Metrics Row */}
            {holdings.length > 0 && summary.hasExecutable ? (
              <View style={styles.statGrid}>
                <NeuSurface depth="raised" radius={Radii.lg} style={styles.statTile}>
                  <Text style={[Typography.title, TabularNums, { color: summaryAccentColor }]}>
                    {summary.keptPct !== null ? `${summary.keptPct.toFixed(1)}%` : '—'}
                  </Text>
                  <Text style={Typography.label}>Value kept on exit</Text>
                </NeuSurface>

                <NeuSurface depth="raised" radius={Radii.lg} style={styles.statTile}>
                  <Text style={[Typography.title, TabularNums]}>
                    {summary.deltaUsd < 0 ? `-${formatUsd(Math.abs(summary.deltaUsd))}` : formatUsd(summary.deltaUsd)}
                  </Text>
                  <Text style={Typography.label}>Price impact</Text>
                </NeuSurface>
              </View>
            ) : null}

            {/* Section Header + USDC / SOL / SKR Pill Switch */}
            <View style={styles.sectionHeader}>
              <Text style={Typography.title}>{isShowingDemo ? 'Demo Wallet' : 'Holdings'}</Text>
              <NeuSegmentedControl
                options={OUTPUT_OPTIONS}
                value={outputMint}
                onChange={setOutputMint}
                accessibilityLabel="Output token"
              />
            </View>

            {/* Holdings List Panel */}
            {holdings.length === 0 ? (
              <NeuSurface depth="raised" style={styles.emptyCard}>
                <Text style={Typography.title}>No tokens found</Text>
                <Text style={Typography.body}>
                  This wallet holds no SPL tokens. Preview the demo wallet to see real exit quotes.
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
                    item.status === 'executable' &&
                    Boolean(item.quoteExpiresAt) &&
                    nowMs >= new Date(item.quoteExpiresAt!).getTime()
                  const effectiveStatus: HoldingQuoteStatus = isExpired ? 'quote_expired' : item.status
                  const meta = getGapMeta(effectiveStatus, item.exitGapPct)
                  const outDecimals = getOutputMintDecimals(item.outputSymbol)
                  const minDisplay =
                    item.minOutUi !== null && item.minOutUi !== undefined
                      ? formatTokenAmount(item.minOutUi, item.outputSymbol)
                      : item.minOutRaw
                        ? formatExactRawTokenAmount(item.minOutRaw, outDecimals, item.outputSymbol)
                        : '—'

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
                            {formatUsd(item.referenceValueUsd)}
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

            {/* Quiet Bottom Alert & Settings Tools */}
            <View style={styles.footerTools}>
              <NeuSurface depth="inset" radius={Radii.lg} style={styles.toolsCard}>
                <NeuButton
                  variant="secondary"
                  label="Send Test Alert (Local)"
                  onPress={() => void handleLocalAlert()}
                  testID="send-local-alert-button"
                />
                <NeuDisclosure
                  title="Alert & app settings"
                  expanded={showTools}
                  onToggle={() => {
                    setDraftApiUrl(apiBaseUrl)
                    setShowTools((v) => !v)
                  }}
                >
                  <View style={styles.remoteToolsBody}>
                    <Text style={Typography.label}>{pushStatusMessage}</Text>
                    <NeuButton
                      variant="secondary"
                      label="Send Remote Push"
                      disabled={!pushToken || !isSessionVerified}
                      onPress={() => void handleRemoteAlert()}
                      testID="send-remote-alert-button"
                    />
                    <NeuButton variant="ghost" label="Replay Intro Guide" onPress={() => void replayOnboarding()} />

                    {ALLOW_URL_SWITCH ? (
                      <View style={styles.devEndpointBlock}>
                        <Text style={Typography.label}>Backend API (Dev)</Text>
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
                              setShowTools(false)
                            }}
                            style={styles.presetBtn}
                          />
                        </View>
                      </View>
                    ) : null}
                  </View>
                </NeuDisclosure>
              </NeuSurface>

              <CoinGeckoAttribution />
            </View>
          </NeuStateReveal>
        )}
      </ScrollView>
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
  scrollContent: {
    paddingHorizontal: Spacing.screen,
    paddingTop: Spacing.sm,
    paddingBottom: Spacing.xl,
    gap: Spacing.lg,
  },
  mainStack: {
    gap: Spacing.lg,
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
  devEndpointBlock: {
    paddingTop: Spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Palette.hairline,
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
    paddingTop: Spacing.sm,
    paddingBottom: Spacing.xs,
    gap: Spacing.xs,
  },
  heroNumber: {
    textAlign: 'center',
  },
  actionPillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  flexBtn: {
    flex: 1,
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
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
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
  remoteToolsBody: {
    gap: Spacing.md,
    paddingBottom: Spacing.xs,
  },
})
