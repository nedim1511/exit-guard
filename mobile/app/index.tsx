import {
  SeekerConnectButton,
  SeekerConnectError,
} from '@solana-mobile/seeker-connect-react-native';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CoinGeckoAttribution } from '@/components/coingecko-attribution';
import { useExitGuard } from '@/components/exitguard-provider';
import { useSeekerWallet } from '@/components/seeker-wallet-provider';
import {
  AppConfig,
  SAMPLE_DEEP_LINK_MINT,
  SAMPLE_DEMO_WALLET,
} from '@/constants/app-config';
import { fetchDemoScan, fetchHealth, fetchWalletScan } from '@/lib/api';
import {
  describeExitGap,
  formatExactRawTokenAmount,
  formatShortAddress,
  formatTokenAmount,
  formatUsd,
} from '@/lib/format';
import type { HoldingQuoteStatus, ScannedHolding } from '@/lib/types';

const ALLOW_URL_SWITCH =
  __DEV__ || process.env.EXPO_PUBLIC_ALLOW_URL_SWITCH === 'true';

function StatusBadge({
  status,
  exitGapPct,
}: {
  status: HoldingQuoteStatus;
  exitGapPct: number | null;
}) {
  if (status === 'executable') {
    const severe = (exitGapPct ?? 0) >= 15;
    const moderate = (exitGapPct ?? 0) >= 5;
    return (
      <View
        style={[
          styles.badge,
          severe ? styles.badgeDanger : moderate ? styles.badgeWarn : styles.badgeGood,
        ]}
      >
        <Text
          style={[
            styles.badgeText,
            severe
              ? styles.badgeTextDanger
              : moderate
                ? styles.badgeTextWarn
                : styles.badgeTextGood,
          ]}
        >
          {exitGapPct !== null
            ? exitGapPct >= 0
              ? `-${exitGapPct.toFixed(1)}% Gap`
              : `+${Math.abs(exitGapPct).toFixed(1)}%`
            : 'Executable'}
        </Text>
      </View>
    );
  }

  const labels: Record<Exclude<HoldingQuoteStatus, 'executable'>, string> = {
    no_route: 'No route',
    no_balance: 'No balance',
    already_in_output: 'Selected output',
    missing_reference_price: 'Missing ref price',
    provider_unavailable: 'Provider unavailable',
    quote_expired: 'Quote expired',
    frozen: 'Frozen',
  };

  return (
    <View style={[styles.badge, styles.badgeNeutral]}>
      <Text style={styles.badgeTextNeutral}>{labels[status]}</Text>
    </View>
  );
}

export default function HomeScreen() {
  const router = useRouter();
  const { account, connect, disconnect } = useSeekerWallet();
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
  } = useExitGuard();

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [draftApiUrl, setDraftApiUrl] = useState(apiBaseUrl);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 5000);
    return () => clearInterval(id);
  }, []);

  const healthQuery = useQuery({
    queryKey: ['health', apiBaseUrl],
    queryFn: () => fetchHealth(apiBaseUrl),
    retry: 1,
  });

  const scanQuery = useQuery({
    queryKey: [
      'scan',
      apiBaseUrl,
      demoMode ? 'demo' : (account?.address ?? 'none'),
      outputMint,
    ],
    queryFn: async () => {
      if (demoMode || !account) {
        return fetchDemoScan(apiBaseUrl, outputMint);
      }
      return fetchWalletScan(apiBaseUrl, account.address, outputMint);
    },
    retry: 1,
  });

  const handleConnect = async () => {
    setActionErr(null);
    setActionMsg(null);
    try {
      const connected = await connect();
      setDemoMode(false);
      setActionMsg(`Wallet connected: ${formatShortAddress(connected.address)}`);
    } catch (err) {
      if (err instanceof SeekerConnectError && err.code === 'cancelled') {
        return;
      }
      setActionErr(err instanceof Error ? err.message : 'Wallet connection failed');
    }
  };

  const handleDisconnect = async () => {
    await clearSession();
    await disconnect();
  };

  const handleSignSession = async () => {
    setActionErr(null);
    setActionMsg(null);
    try {
      const res = await signSession();
      setActionMsg(
        `Session bound via 0-SOL MWA signature (${formatShortAddress(res.walletPubkey)})`
      );
    } catch (err) {
      if (err instanceof SeekerConnectError && err.code === 'cancelled') {
        return;
      }
      setActionErr(err instanceof Error ? err.message : 'Message signing failed');
    }
  };

  const handleLocalAlert = async () => {
    setActionErr(null);
    setActionMsg(null);
    const firstHolding = scanQuery.data?.holdings?.[0];
    const useDemoTarget = Boolean(
      scanQuery.data?.isDemo || !account || (scanQuery.data?.holdings?.length ?? 0) === 0
    );
    const targetMint = firstHolding?.mint || SAMPLE_DEEP_LINK_MINT;
    const targetWallet = useDemoTarget
      ? scanQuery.data?.isDemo
        ? scanQuery.data.walletPubkey
        : SAMPLE_DEMO_WALLET
      : account?.address;
    try {
      await triggerLocalTestAlert({
        mint: targetMint,
        symbol: firstHolding?.symbol,
        isDemo: useDemoTarget,
        wallet: targetWallet,
      });
      setActionMsg(
        'Local Test Alert scheduled! Tap the system notification to test deep-link launch.'
      );
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Local alert failed');
    }
  };

  const handleRemoteAlert = async () => {
    setActionErr(null);
    setActionMsg(null);
    const firstHolding = scanQuery.data?.holdings?.[0];
    const targetMint = firstHolding?.mint || SAMPLE_DEEP_LINK_MINT;
    try {
      const res = await triggerRemoteTestAlert(targetMint);
      if (res.sent) {
        setActionMsg(`Remote Test Alert sent via ${res.provider.toUpperCase()}!`);
      } else {
        setActionErr(res.reason || 'Remote push was not delivered');
      }
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Remote push failed');
    }
  };

  const holdings = scanQuery.data?.holdings ?? [];

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            tintColor="#34D399"
            refreshing={scanQuery.isRefetching}
            onRefresh={() => {
              void healthQuery.refetch();
              void scanQuery.refetch();
            }}
          />
        }
      >
        {/* Top Bar */}
        <View style={styles.headerRow}>
          <View>
            <Text style={styles.brandTitle}>ExitGuard</Text>
            <Text style={styles.brandSubtitle}>
              Position-Sized Exit Truth on Solana
            </Text>
          </View>
          <Pressable
            style={styles.serverPill}
            onPress={() => {
              if (!ALLOW_URL_SWITCH) return;
              setDraftApiUrl(apiBaseUrl);
              setShowServerConfig((v) => !v);
            }}
          >
            <View
              style={[
                styles.statusDot,
                healthQuery.data?.ok ? styles.dotGreen : styles.dotAmber,
              ]}
            />
            <Text style={styles.serverPillText}>
              {healthQuery.data?.ok ? 'API Online' : 'API Check'}
            </Text>
          </Pressable>
        </View>

        {ALLOW_URL_SWITCH && showServerConfig ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Backend API Endpoint (Dev Only)</Text>
            <TextInput
              value={draftApiUrl}
              onChangeText={setDraftApiUrl}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="https://api.example.com"
              placeholderTextColor="#64748B"
              style={styles.input}
            />
            <View style={styles.presetRow}>
              {AppConfig.apiPresets.map((preset) => (
                <Pressable
                  key={preset.url}
                  style={styles.presetChip}
                  onPress={() => setDraftApiUrl(preset.url)}
                >
                  <Text style={styles.presetChipText}>{preset.label}</Text>
                </Pressable>
              ))}
              <Pressable
                style={[styles.presetChip, styles.saveChip]}
                onPress={async () => {
                  await setApiBaseUrl(draftApiUrl);
                  setShowServerConfig(false);
                }}
              >
                <Text style={styles.saveChipText}>Save URL</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {/* Wallet & Session Card */}
        <View style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={styles.cardTitle}>
              {account ? 'Connected Wallet (Mainnet)' : 'Wallet Connection'}
            </Text>
            {account ? (
              <View style={styles.sessionTag}>
                <Text style={styles.sessionTagText}>
                  {isSessionVerified ? 'Session Bound ✓' : 'Unverified'}
                </Text>
              </View>
            ) : null}
          </View>

          {account ? (
            <View style={styles.walletSection}>
              <Text style={styles.monoAddr}>{account.address}</Text>
              <View style={styles.buttonRow}>
                {!isSessionVerified ? (
                  <Pressable
                    style={[styles.primaryBtn, styles.flexBtn]}
                    onPress={handleSignSession}
                    disabled={isSigningSession}
                    testID="sign-session-button"
                  >
                    {isSigningSession ? (
                      <ActivityIndicator color="#05130D" size="small" />
                    ) : (
                      <Text style={styles.primaryBtnText}>
                        Sign Session (0 SOL Fee)
                      </Text>
                    )}
                  </Pressable>
                ) : (
                  <Pressable
                    style={[styles.secondaryBtn, styles.flexBtn]}
                    onPress={() => setDemoMode(!demoMode)}
                    testID="toggle-demo-mode"
                  >
                    <Text style={styles.secondaryBtnText}>
                      {demoMode ? 'View My Wallet' : 'Preview Demo Wallet'}
                    </Text>
                  </Pressable>
                )}

                <Pressable
                  style={styles.outlineBtn}
                  onPress={() => void handleDisconnect()}
                  testID="disconnect-button"
                >
                  <Text style={styles.outlineBtnText}>Disconnect</Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <View style={styles.walletSection}>
              <SeekerConnectButton
                enabled
                onPress={() => void handleConnect()}
                style={{ height: 56 }}
                testID="connect-with-seeker"
              />
              <Pressable
                style={styles.secondaryBtn}
                onPress={() => {
                  setDemoMode(true);
                  void scanQuery.refetch();
                }}
                testID="demo-wallet-preview-button"
              >
                <Text style={styles.secondaryBtnText}>
                  1-Tap Demo Wallet Preview (Read-Only)
                </Text>
              </Pressable>
            </View>
          )}
        </View>

        {/* Alert & Deep-Link Test Controls */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Reserve Alerts &amp; Deep-Link Proof</Text>
          <Text style={styles.helperText}>{pushStatusMessage}</Text>
          <View style={styles.buttonRow}>
            <Pressable
              style={[styles.secondaryBtn, styles.flexBtn]}
              onPress={() => void handleLocalAlert()}
              testID="send-local-alert-button"
            >
              <Text style={styles.secondaryBtnText}>Send Test Alert (Local)</Text>
            </Pressable>
            <Pressable
              style={[
                styles.outlineBtn,
                styles.flexBtn,
                (!pushToken || !isSessionVerified) && styles.disabledBtn,
              ]}
              onPress={() => void handleRemoteAlert()}
              testID="send-remote-alert-button"
            >
              <Text style={styles.outlineBtnText}>Send Remote Push</Text>
            </Pressable>
          </View>
        </View>

        {actionMsg ? (
          <View style={styles.infoBanner}>
            <Text style={styles.infoBannerText}>{actionMsg}</Text>
          </View>
        ) : null}

        {actionErr ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorBannerText}>{actionErr}</Text>
          </View>
        ) : null}

        {/* Mode & Output Mint Toggle */}
        <View style={styles.sectionHeader}>
          <View>
            <Text style={styles.sectionTitle}>
              {demoMode || !account
                ? 'Demo Wallet: Paper vs. Real Exit'
                : 'Your Holdings: Paper vs. Real Exit'}
            </Text>
            <Text style={styles.sectionMeta}>
              {scanQuery.data
                ? `${scanQuery.data.returnedCount} of ${scanQuery.data.totalSplHoldings} SPL holdings · ${formatShortAddress(scanQuery.data.walletPubkey)}`
                : 'Comparing CoinGecko spot vs. full-position Jupiter quote'}
            </Text>
          </View>

          <View style={styles.outputToggle}>
            {(['USDC', 'SKR'] as const).map((sym) => (
              <Pressable
                key={sym}
                style={[
                  styles.togglePill,
                  outputMint === sym && styles.togglePillActive,
                ]}
                onPress={() => setOutputMint(sym)}
              >
                <Text
                  style={[
                    styles.togglePillText,
                    outputMint === sym && styles.togglePillTextActive,
                  ]}
                >
                  {sym}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        {scanQuery.isLoading ? (
          <View style={styles.loadingCard}>
            <ActivityIndicator color="#34D399" size="large" />
            <Text style={styles.helperText}>
              Fetching SPL balances, CoinGecko prices, and full-position Jupiter quotes...
            </Text>
          </View>
        ) : scanQuery.error ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorBannerText}>
              {scanQuery.error instanceof Error
                ? scanQuery.error.message
                : 'Failed to scan holdings'}
            </Text>
            <Pressable
              style={styles.retryLink}
              onPress={() => void scanQuery.refetch()}
            >
              <Text style={styles.retryLinkText}>Retry Scan</Text>
            </Pressable>
          </View>
        ) : holdings.length === 0 ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>No SPL Tokens Found in Connected Wallet</Text>
            <Text style={styles.helperText}>
              Empty wallet? Tap Demo Wallet Preview above to inspect real long-tail
              exit gaps, or tap Send Test Alert (Local) to test cold-start deep links.
            </Text>
            <Pressable
              style={styles.primaryBtn}
              onPress={() => setDemoMode(true)}
            >
              <Text style={styles.primaryBtnText}>Open Demo Wallet Preview</Text>
            </Pressable>
          </View>
        ) : (
          holdings.map((item: ScannedHolding) => {
            const isExpired =
              item.status === 'executable' &&
              Boolean(item.quoteExpiresAt) &&
              nowMs >= new Date(item.quoteExpiresAt!).getTime();
            const effectiveStatus: HoldingQuoteStatus = isExpired
              ? 'quote_expired'
              : item.status;
            const gapDesc = isExpired
              ? 'Quote expired — pull down to refresh'
              : describeExitGap(item.exitGapPct);

            return (
              <Pressable
                key={item.mint}
                style={styles.holdingCard}
                onPress={() =>
                  router.push({
                    pathname: '/holding/[mint]',
                    params: {
                      mint: item.mint,
                      isDemo: scanQuery.data?.isDemo ? '1' : '0',
                      wallet: scanQuery.data?.walletPubkey ?? '',
                    },
                  })
                }
              >
                <View style={styles.rowBetween}>
                  <View style={styles.tokenHeader}>
                    <Text style={styles.tokenSymbol}>{item.symbol}</Text>
                    <Text style={styles.tokenBalance}>
                      {formatTokenAmount(item.spendableUi)}
                    </Text>
                  </View>
                  <StatusBadge
                    status={effectiveStatus}
                    exitGapPct={item.exitGapPct}
                  />
                </View>

                <View style={styles.metricsGrid}>
                  <View style={styles.metricCol}>
                    <Text style={styles.metricLabel}>1. CoinGecko Ref</Text>
                    <Text style={styles.metricValue}>
                      {formatUsd(item.referenceValueUsd)}
                    </Text>
                  </View>
                  <View style={styles.metricCol}>
                    <Text style={styles.metricLabel}>
                      2. Full {item.outputSymbol} Quote
                    </Text>
                    <Text style={styles.metricValue}>
                      {item.executableOutUi !== null
                        ? formatTokenAmount(item.executableOutUi, item.outputSymbol)
                        : '—'}
                    </Text>
                  </View>
                </View>

                <View style={styles.minRow}>
                  <Text style={styles.metricLabel}>
                    3. Min {item.outputSymbol} Received
                  </Text>
                  <Text style={styles.minVal}>
                    {item.minOutRaw
                      ? formatExactRawTokenAmount(item.minOutRaw, 6, item.outputSymbol)
                      : '—'}
                  </Text>
                </View>

                {gapDesc ? (
                  <Text style={styles.gapStatement}>{gapDesc}</Text>
                ) : item.statusReason ? (
                  <Text style={styles.statusReason}>{item.statusReason}</Text>
                ) : null}

                {item.pinnedPool ? (
                  <Text style={styles.poolLine}>
                    Pinned pool:{' '}
                    {item.pinnedPool.poolName ||
                      formatShortAddress(item.pinnedPool.poolAddress)}{' '}
                    · Reserve {formatUsd(item.pinnedPool.currentReserveUsd)}
                  </Text>
                ) : null}
              </Pressable>
            );
          })
        )}

        <CoinGeckoAttribution />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#070C17' },
  scrollContent: { padding: 16, gap: 14, paddingBottom: 36 },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brandTitle: {
    color: '#F8FAFC',
    fontSize: 26,
    fontWeight: '800',
    letterSpacing: -0.5,
  },
  brandSubtitle: { color: '#94A3B8', fontSize: 13, marginTop: 2 },
  serverPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#111A2E',
    borderWidth: 1,
    borderColor: '#1E2D4A',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 999,
  },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  dotGreen: { backgroundColor: '#34D399' },
  dotAmber: { backgroundColor: '#F59E0B' },
  serverPillText: { color: '#CBD5E1', fontSize: 12, fontWeight: '600' },
  card: {
    backgroundColor: '#0E1729',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#1D2B44',
    padding: 14,
    gap: 10,
  },
  cardTitle: { color: '#F1F5F9', fontSize: 15, fontWeight: '700' },
  helperText: { color: '#94A3B8', fontSize: 12, lineHeight: 17 },
  input: {
    backgroundColor: '#070C17',
    color: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#283857',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
  },
  presetRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  presetChip: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: '#16233B',
  },
  presetChipText: { color: '#CBD5E1', fontSize: 12, fontWeight: '600' },
  saveChip: { backgroundColor: '#34D399' },
  saveChipText: { color: '#04140D', fontSize: 12, fontWeight: '700' },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sessionTag: {
    backgroundColor: '#133529',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  sessionTagText: { color: '#34D399', fontSize: 11, fontWeight: '700' },
  walletSection: { gap: 10 },
  monoAddr: { color: '#CBD5E1', fontSize: 12, fontFamily: 'monospace' },
  buttonRow: { flexDirection: 'row', gap: 10 },
  flexBtn: { flex: 1 },
  primaryBtn: {
    backgroundColor: '#34D399',
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { color: '#04140D', fontSize: 13, fontWeight: '800' },
  secondaryBtn: {
    backgroundColor: '#172542',
    borderWidth: 1,
    borderColor: '#2A3F68',
    borderRadius: 10,
    paddingVertical: 11,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: { color: '#E2E8F0', fontSize: 13, fontWeight: '700' },
  outlineBtn: {
    borderWidth: 1,
    borderColor: '#2E3F5E',
    borderRadius: 10,
    paddingVertical: 11,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  outlineBtnText: { color: '#CBD5E1', fontSize: 13, fontWeight: '600' },
  disabledBtn: { opacity: 0.5 },
  infoBanner: {
    backgroundColor: '#0F2A22',
    borderColor: '#1E5A46',
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
  },
  infoBannerText: { color: '#6EE7B7', fontSize: 13, lineHeight: 18 },
  errorBanner: {
    backgroundColor: '#2B1218',
    borderColor: '#692533',
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    gap: 8,
  },
  errorBannerText: { color: '#FDA4AF', fontSize: 13, lineHeight: 18 },
  retryLink: { alignSelf: 'flex-start' },
  retryLinkText: { color: '#FDE68A', fontWeight: '700', fontSize: 13 },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginTop: 4,
  },
  sectionTitle: { color: '#F8FAFC', fontSize: 17, fontWeight: '800' },
  sectionMeta: { color: '#94A3B8', fontSize: 12, marginTop: 2 },
  outputToggle: {
    flexDirection: 'row',
    backgroundColor: '#0E1729',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#1D2B44',
    padding: 3,
  },
  togglePill: { paddingVertical: 6, paddingHorizontal: 11, borderRadius: 7 },
  togglePillActive: { backgroundColor: '#34D399' },
  togglePillText: { color: '#94A3B8', fontSize: 12, fontWeight: '700' },
  togglePillTextActive: { color: '#04140D' },
  loadingCard: {
    backgroundColor: '#0E1729',
    borderRadius: 14,
    padding: 28,
    alignItems: 'center',
    gap: 12,
  },
  holdingCard: {
    backgroundColor: '#0E1729',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#1E2D4A',
    padding: 14,
    gap: 10,
  },
  tokenHeader: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  tokenSymbol: { color: '#F8FAFC', fontSize: 18, fontWeight: '800' },
  tokenBalance: { color: '#94A3B8', fontSize: 13, fontWeight: '600' },
  badge: { borderRadius: 999, paddingVertical: 4, paddingHorizontal: 10 },
  badgeDanger: { backgroundColor: '#3B141D' },
  badgeWarn: { backgroundColor: '#3B2A12' },
  badgeGood: { backgroundColor: '#113528' },
  badgeNeutral: { backgroundColor: '#1B273F' },
  badgeText: { fontSize: 12, fontWeight: '800' },
  badgeTextDanger: { color: '#FB7185' },
  badgeTextWarn: { color: '#FBBF24' },
  badgeTextGood: { color: '#34D399' },
  badgeTextNeutral: { color: '#CBD5E1', fontSize: 12, fontWeight: '700' },
  metricsGrid: { flexDirection: 'row', gap: 12 },
  metricCol: {
    flex: 1,
    backgroundColor: '#08101F',
    borderRadius: 10,
    padding: 10,
    gap: 3,
  },
  minRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#08101F',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  minVal: { color: '#E2E8F0', fontSize: 13, fontWeight: '700' },
  metricLabel: { color: '#7D90B2', fontSize: 11, fontWeight: '600' },
  metricValue: { color: '#F1F5F9', fontSize: 15, fontWeight: '700' },
  gapStatement: { color: '#FCD34D', fontSize: 12, fontWeight: '600' },
  statusReason: { color: '#94A3B8', fontSize: 12 },
  poolLine: { color: '#64748B', fontSize: 11 },
});
