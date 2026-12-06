import { SeekerConnectButton, SeekerConnectError } from '@solana-mobile/seeker-connect-react-native'
import { useQuery } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import React, { useEffect, useState } from 'react'
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { CoinGeckoAttribution } from '@/components/coingecko-attribution'
import { useExitGuards } from '@/components/exitguards-provider'
import { useSeekerWallet } from '@/components/seeker-wallet-provider'
import { AppConfig, SAMPLE_DEEP_LINK_MINT, SAMPLE_DEMO_WALLET } from '@/constants/app-config'
import { fetchDemoScan, fetchHealth, fetchWalletScan } from '@/lib/api'
import {
  describeExitGap,
  formatExactRawTokenAmount,
  formatShortAddress,
  formatTokenAmount,
  formatUsd,
} from '@/lib/format'
import type { HoldingQuoteStatus, ScannedHolding } from '@/lib/types'
import {
  NeuBanner,
  NeuButton,
  NeuIcon,
  NeuInput,
  NeuSegmentedControl,
  NeuSkeleton,
  NeuStateReveal,
  NeuSurface,
  triggerLightHaptic,
} from '@/theme/neu'
import { Palette, Radii, Spacing, TabularNums, TouchTarget, Typography } from '@/theme/tokens'

const ALLOW_URL_SWITCH = __DEV__ || process.env.EXPO_PUBLIC_ALLOW_URL_SWITCH === 'true'

const STATUS_LABELS: Record<Exclude<HoldingQuoteStatus, 'executable'>, string> = {
  no_route: 'No route',
  no_balance: 'No balance',
  already_in_output: 'Selected output',
  missing_reference_price: 'Missing ref price',
  provider_unavailable: 'Provider unavailable',
  quote_expired: 'Quote expired',
  frozen: 'Frozen',
}

function GapIndicator({ status, exitGapPct }: { status: HoldingQuoteStatus; exitGapPct: number | null }) {
  if (status === 'executable') {
    const severe = (exitGapPct ?? 0) >= 15
    const moderate = (exitGapPct ?? 0) >= 5
    const color = severe ? Palette.error : moderate ? Palette.warning : Palette.success
    const label =
      exitGapPct !== null
        ? exitGapPct >= 0
          ? `-${exitGapPct.toFixed(1)}%`
          : `+${Math.abs(exitGapPct).toFixed(1)}%`
        : 'Executable'

    return (
      <View style={styles.gapReadout}>
        <Text style={[Typography.bodyStrong, TabularNums, { color }]}>{label}</Text>
        <NeuIcon name="chevron-right" color={Palette.textMuted} size={13} />
      </View>
    )
  }

  return (
    <View style={styles.gapReadout}>
      <Text style={[Typography.caption, { color: Palette.textMuted }]}>{STATUS_LABELS[status]}</Text>
      <NeuIcon name="chevron-right" color={Palette.textMuted} size={13} />
    </View>
  )
}

function HoldingsSkeleton() {
  return (
    <View style={styles.listContainer} accessibilityLabel="Loading holdings">
      {[0, 1, 2].map((idx) => (
        <View key={idx} style={[styles.holdingRow, idx < 2 && styles.holdingRowDivider]}>
          <View style={styles.rowBetween}>
            <View style={styles.skeletonLeft}>
              <NeuSkeleton width={76} height={18} radius={6} />
              <NeuSkeleton width={64} height={13} radius={6} />
            </View>
            <NeuSkeleton width={56} height={18} radius={6} />
          </View>
          <View style={styles.metricsRow}>
            <View style={styles.metricBlock}>
              <NeuSkeleton width={82} height={12} radius={5} />
              <NeuSkeleton width={96} height={16} radius={6} />
            </View>
            <View style={styles.metricBlock}>
              <NeuSkeleton width={92} height={12} radius={5} />
              <NeuSkeleton width={112} height={16} radius={6} />
            </View>
          </View>
          <NeuSkeleton width="78%" height={12} radius={5} />
        </View>
      ))}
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
    isSessionVerified,
    isSigningSession,
    signSession,
    clearSession,
    pushStatusMessage,
    pushToken,
    triggerLocalTestAlert,
    triggerRemoteTestAlert,
  } = useExitGuards()

  const [nowMs, setNowMs] = useState(() => Date.now())
  const [actionMsg, setActionMsg] = useState<string | null>(null)
  const [actionErr, setActionErr] = useState<string | null>(null)
  const [showServerConfig, setShowServerConfig] = useState(false)
  const [showAlertDetails, setShowAlertDetails] = useState(false)
  const [draftApiUrl, setDraftApiUrl] = useState(apiBaseUrl)

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 5000)
    return () => clearInterval(id)
  }, [])

  const healthQuery = useQuery({
    queryKey: ['health', apiBaseUrl],
    queryFn: () => fetchHealth(apiBaseUrl),
    retry: 1,
  })

  const scanQuery = useQuery({
    queryKey: ['scan', apiBaseUrl, demoMode ? 'demo' : (account?.address ?? 'none'), outputMint],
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
      setActionMsg(`Wallet connected: ${formatShortAddress(connected.address)}`)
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
  }

  const handleSignSession = async () => {
    setActionErr(null)
    setActionMsg(null)
    try {
      const res = await signSession()
      setActionMsg(`Session bound via 0-SOL MWA signature (${formatShortAddress(res.walletPubkey)})`)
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
      setActionMsg('Local Test Alert scheduled! Tap the system notification to test deep-link launch.')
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
        setActionMsg(`Remote Test Alert sent via ${res.provider.toUpperCase()}!`)
      } else {
        setActionErr(res.reason || 'Remote push was not delivered')
      }
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Remote push failed')
    }
  }

  const holdings = scanQuery.data?.holdings ?? []

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom', 'left', 'right']}>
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
              void healthQuery.refetch()
              void scanQuery.refetch()
            }}
          />
        }
      >
        {/* Top Bar */}
        <View style={styles.headerRow}>
          <View style={styles.headerTitleWrap}>
            <Text style={Typography.display}>ExitGuards</Text>
            <Text style={Typography.caption}>Position-Sized Exit Truth on Solana</Text>
          </View>
          <Pressable
            style={styles.apiStatusTap}
            onPress={() => {
              if (!ALLOW_URL_SWITCH) return
              triggerLightHaptic()
              setDraftApiUrl(apiBaseUrl)
              setShowServerConfig((v) => !v)
            }}
            accessibilityRole={ALLOW_URL_SWITCH ? 'button' : 'text'}
          >
            <NeuIcon name="dot" color={healthQuery.data?.ok ? Palette.success : Palette.warning} size={13} />
            <Text style={[Typography.caption, { color: Palette.textSecondary }]}>
              {healthQuery.data?.ok ? 'API Online' : 'API Check'}
            </Text>
          </Pressable>
        </View>

        {ALLOW_URL_SWITCH && showServerConfig ? (
          <NeuStateReveal>
            <NeuSurface depth="raised" style={styles.card}>
              <Text style={Typography.bodyStrong}>Backend API Endpoint (Dev Only)</Text>
              <NeuInput
                value={draftApiUrl}
                onChangeText={setDraftApiUrl}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="https://api.exitguards.com"
              />
              <View style={styles.presetRow}>
                {AppConfig.apiPresets.map((preset) => (
                  <NeuButton
                    key={preset.url}
                    variant="secondary"
                    label={preset.label}
                    onPress={() => setDraftApiUrl(preset.url)}
                    style={styles.presetBtn}
                    textStyle={Typography.caption}
                  />
                ))}
                <NeuButton
                  variant="primary"
                  label="Save URL"
                  onPress={async () => {
                    await setApiBaseUrl(draftApiUrl)
                    setShowServerConfig(false)
                  }}
                  style={styles.presetBtn}
                  textStyle={styles.saveBtnText}
                />
              </View>
            </NeuSurface>
          </NeuStateReveal>
        ) : null}

        {/* Primary Wallet Card */}
        <NeuSurface depth="raised" style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={Typography.caption}>{account ? 'Connected Wallet (Mainnet)' : 'Wallet Connection'}</Text>
            {account ? (
              <View style={styles.sessionStatus}>
                <NeuIcon
                  name={isSessionVerified ? 'check' : 'dot'}
                  color={isSessionVerified ? Palette.success : Palette.warning}
                  size={11}
                />
                <Text
                  style={[
                    Typography.caption,
                    {
                      color: isSessionVerified ? Palette.success : Palette.warning,
                    },
                  ]}
                >
                  {isSessionVerified ? 'Session Bound' : 'Unverified'}
                </Text>
              </View>
            ) : null}
          </View>

          {account ? (
            <View style={styles.walletSection}>
              <Text
                style={[Typography.body, TabularNums, styles.walletAddress]}
                numberOfLines={1}
                ellipsizeMode="middle"
              >
                {account.address}
              </Text>
              <View style={styles.buttonRow}>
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
                    variant="secondary"
                    label={demoMode ? 'View My Wallet' : 'Preview Demo Wallet'}
                    onPress={() => setDemoMode(!demoMode)}
                    style={styles.flexBtn}
                    testID="toggle-demo-mode"
                  />
                )}

                <NeuButton
                  variant="ghost"
                  label="Disconnect"
                  onPress={() => void handleDisconnect()}
                  testID="disconnect-button"
                />
              </View>
            </View>
          ) : (
            <View style={styles.walletSection}>
              <View style={styles.seekerWrap}>
                <SeekerConnectButton
                  enabled
                  onPress={() => {
                    triggerLightHaptic()
                    void handleConnect()
                  }}
                  style={styles.seekerBtn}
                  testID="connect-with-seeker"
                />
              </View>
              <NeuButton
                variant="ghost"
                label="1-Tap Demo Wallet Preview (Read-Only)"
                onPress={() => {
                  setDemoMode(true)
                  void scanQuery.refetch()
                }}
                testID="demo-wallet-preview-button"
              />
            </View>
          )}
        </NeuSurface>

        {/* Quiet Single-Row Alerts Utility + Progressive Disclosure */}
        <View style={styles.alertsUtility}>
          <View style={styles.alertsRow}>
            <Pressable
              style={({ pressed }) => [styles.alertQuickAction, pressed && styles.rowPressed]}
              onPress={() => {
                triggerLightHaptic()
                void handleLocalAlert()
              }}
              testID="send-local-alert-button"
              accessibilityRole="button"
            >
              <Text style={[Typography.body, styles.alertActionText]}>Send Test Alert (Local)</Text>
            </Pressable>
            <Pressable
              style={({ pressed }) => [styles.alertDetailsTrigger, pressed && styles.rowPressed]}
              onPress={() => {
                triggerLightHaptic()
                setShowAlertDetails((v) => !v)
              }}
              accessibilityRole="button"
              accessibilityState={{ expanded: showAlertDetails }}
            >
              <Text style={Typography.caption}>{showAlertDetails ? 'Hide alerts' : 'Alerts'}</Text>
              <NeuIcon name="chevron-down" color={Palette.textMuted} size={12} />
            </Pressable>
          </View>

          {showAlertDetails ? (
            <NeuStateReveal style={styles.alertExpanded}>
              <Text style={Typography.caption}>Reserve Alerts &amp; Deep-Link Proof</Text>
              <Text style={Typography.body}>{pushStatusMessage}</Text>
              <NeuButton
                variant="secondary"
                label="Send Remote Push"
                disabled={!pushToken || !isSessionVerified}
                onPress={() => void handleRemoteAlert()}
                testID="send-remote-alert-button"
              />
            </NeuStateReveal>
          ) : null}
        </View>

        {actionMsg ? (
          <NeuBanner tone="info">
            <Text style={[Typography.body, { color: Palette.textPrimary }]}>{actionMsg}</Text>
          </NeuBanner>
        ) : null}

        {actionErr ? (
          <NeuBanner tone="error">
            <Text style={[Typography.body, { color: Palette.textPrimary }]}>{actionErr}</Text>
          </NeuBanner>
        ) : null}

        {/* Holdings Section Header + Output Mint Segmented Control */}
        <View style={styles.sectionHeader}>
          <View style={styles.sectionTitleWrap}>
            <Text style={Typography.title}>
              {demoMode || !account ? 'Demo Wallet: Paper vs. Real Exit' : 'Your Holdings: Paper vs. Real Exit'}
            </Text>
            <Text style={[Typography.caption, TabularNums]}>
              {scanQuery.data
                ? `${scanQuery.data.returnedCount} of ${scanQuery.data.totalSplHoldings} SPL holdings · ${formatShortAddress(scanQuery.data.walletPubkey)}`
                : 'Comparing CoinGecko spot vs. full-position Jupiter quote'}
            </Text>
          </View>

          <NeuSegmentedControl
            options={['USDC', 'SKR'] as const}
            value={outputMint}
            onChange={setOutputMint}
            accessibilityLabel="Output token"
          />
        </View>

        {/* Holdings List (Flat rows on base surface — zero blurred shadows in list) */}
        {scanQuery.isLoading ? (
          <HoldingsSkeleton />
        ) : scanQuery.error ? (
          <NeuBanner
            tone="error"
            action={
              <NeuButton
                variant="secondary"
                label="Retry Scan"
                onPress={() => void scanQuery.refetch()}
                style={styles.retryBtn}
              />
            }
          >
            <Text style={[Typography.body, { color: Palette.textPrimary }]}>
              {scanQuery.error instanceof Error ? scanQuery.error.message : 'Failed to scan holdings'}
            </Text>
          </NeuBanner>
        ) : holdings.length === 0 ? (
          <NeuStateReveal>
            <NeuSurface depth="raised" style={styles.emptyCard}>
              <Text style={Typography.title}>No SPL Tokens Found in Connected Wallet</Text>
              <Text style={Typography.body}>
                Empty wallet? Tap Demo Wallet Preview above to inspect real long-tail exit gaps, or tap Send Test Alert
                (Local) to test cold-start deep links.
              </Text>
              <NeuButton variant="primary" label="Open Demo Wallet Preview" onPress={() => setDemoMode(true)} />
            </NeuSurface>
          </NeuStateReveal>
        ) : (
          <NeuStateReveal style={styles.listContainer}>
            {holdings.map((item: ScannedHolding, index: number) => {
              const isExpired =
                item.status === 'executable' &&
                Boolean(item.quoteExpiresAt) &&
                nowMs >= new Date(item.quoteExpiresAt!).getTime()
              const effectiveStatus: HoldingQuoteStatus = isExpired ? 'quote_expired' : item.status
              const gapDesc = isExpired ? 'Quote expired — pull down to refresh' : describeExitGap(item.exitGapPct)
              const severeGap = effectiveStatus === 'executable' && (item.exitGapPct ?? 0) >= 15
              const moderateGap = effectiveStatus === 'executable' && (item.exitGapPct ?? 0) >= 5 && !severeGap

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
                  <View style={styles.rowBetween}>
                    <View style={styles.tokenHeader}>
                      <Text style={Typography.bodyStrong}>{item.symbol}</Text>
                      <Text style={[Typography.caption, TabularNums]}>{formatTokenAmount(item.spendableUi)}</Text>
                    </View>
                    <GapIndicator status={effectiveStatus} exitGapPct={item.exitGapPct} />
                  </View>

                  <View style={styles.metricsRow}>
                    <View style={styles.metricBlock}>
                      <Text style={Typography.caption}>CoinGecko Ref</Text>
                      <Text style={[Typography.bodyStrong, TabularNums]}>{formatUsd(item.referenceValueUsd)}</Text>
                    </View>
                    <View style={styles.metricBlock}>
                      <Text style={Typography.caption}>Full {item.outputSymbol} Quote</Text>
                      <Text style={[Typography.bodyStrong, TabularNums]}>
                        {item.executableOutUi !== null
                          ? formatTokenAmount(item.executableOutUi, item.outputSymbol)
                          : '—'}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.minInlineRow}>
                    <Text style={Typography.caption}>Min {item.outputSymbol} Received</Text>
                    <Text style={[Typography.caption, TabularNums, { color: Palette.textSecondary }]}>
                      {item.minOutRaw ? formatExactRawTokenAmount(item.minOutRaw, 6, item.outputSymbol) : '—'}
                    </Text>
                  </View>

                  {gapDesc ? (
                    <Text
                      style={[
                        Typography.caption,
                        {
                          color: isExpired
                            ? Palette.warning
                            : severeGap
                              ? Palette.error
                              : moderateGap
                                ? Palette.warning
                                : Palette.textSecondary,
                        },
                      ]}
                    >
                      {gapDesc}
                    </Text>
                  ) : item.statusReason ? (
                    <Text style={Typography.caption}>{item.statusReason}</Text>
                  ) : null}

                  {item.pinnedPool ? (
                    <Text style={[Typography.caption, TabularNums]} numberOfLines={1}>
                      Pinned pool: {item.pinnedPool.poolName || formatShortAddress(item.pinnedPool.poolAddress)} ·
                      Reserve {formatUsd(item.pinnedPool.currentReserveUsd)}
                    </Text>
                  ) : null}
                </Pressable>
              )
            })}
          </NeuStateReveal>
        )}

        <CoinGeckoAttribution />
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: Palette.surface,
  },
  scrollContent: {
    paddingHorizontal: Spacing.screen,
    paddingTop: Spacing.base,
    paddingBottom: Spacing.xl,
    gap: Spacing.lg,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
  },
  headerTitleWrap: {
    flex: 1,
    gap: 2,
  },
  apiStatusTap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    minHeight: TouchTarget.minHeight,
    paddingHorizontal: Spacing.sm,
  },
  card: {
    padding: Spacing.base,
    gap: Spacing.md,
  },
  emptyCard: {
    padding: Spacing.screen,
    gap: Spacing.base,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
  },
  sessionStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  walletSection: {
    gap: Spacing.md,
  },
  walletAddress: {
    color: Palette.textPrimary,
  },
  seekerWrap: {
    borderRadius: Radii.md,
    overflow: 'hidden',
  },
  seekerBtn: {
    height: 52,
  },
  buttonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  flexBtn: {
    flex: 1,
  },
  presetRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  presetBtn: {
    flexGrow: 1,
  },
  saveBtnText: {
    color: Palette.textOnAccent,
  },
  alertsUtility: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: Palette.hairline,
    paddingVertical: Spacing.xs,
  },
  alertsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  alertQuickAction: {
    minHeight: TouchTarget.minHeight,
    justifyContent: 'center',
    paddingRight: Spacing.md,
    borderRadius: Spacing.sm,
  },
  alertActionText: {
    color: Palette.textSecondary,
    fontWeight: '500',
  },
  alertDetailsTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: TouchTarget.minHeight,
    paddingLeft: Spacing.md,
    borderRadius: Spacing.sm,
  },
  alertExpanded: {
    paddingTop: Spacing.sm,
    paddingBottom: Spacing.md,
    gap: Spacing.md,
  },
  rowPressed: {
    opacity: 0.72,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
  },
  sectionTitleWrap: {
    flex: 1,
    minWidth: 0,
    gap: Spacing.xs,
  },
  retryBtn: {
    alignSelf: 'flex-start',
  },
  listContainer: {
    marginTop: -Spacing.sm,
  },
  holdingRow: {
    paddingVertical: Spacing.base,
    paddingHorizontal: Spacing.xs,
    gap: Spacing.sm,
    borderRadius: Radii.md,
  },
  holdingRowDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Palette.hairline,
  },
  holdingRowPressed: {
    backgroundColor: Palette.surfaceInset,
  },
  tokenHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: Spacing.sm,
    flex: 1,
    minWidth: 0,
  },
  gapReadout: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  metricsRow: {
    flexDirection: 'row',
    gap: Spacing.base,
    marginTop: Spacing.xs,
  },
  metricBlock: {
    flex: 1,
    gap: 2,
  },
  minInlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  skeletonLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
})
