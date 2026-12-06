import { SeekerConnectError } from '@solana-mobile/seeker-connect-react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { toUint8Array } from 'js-base64';
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CoinGeckoAttribution } from '@/components/coingecko-attribution';
import { useExitGuard } from '@/components/exitguard-provider';
import { useSeekerWallet } from '@/components/seeker-wallet-provider';
import {
  ApiError,
  buildSwapTx,
  fetchHoldingDetail,
  registerWatch,
  removeWatch,
} from '@/lib/api';
import {
  describeExitGap,
  formatExactRawTokenAmount,
  formatShortAddress,
  formatTimestamp,
  formatTokenAmount,
  formatUsd,
} from '@/lib/format';
import type { OutputMintSymbol } from '@/lib/types';

interface ReviewedConfirmQuote {
  inputMint: string;
  symbol: string;
  outputSymbol: OutputMintSymbol;
  spendableRaw: string;
  spendableUi: number;
  executableOutUi: number | null;
  minOutRaw: string;
  routeLabels: string[];
  quoteExpiresAt: string;
}

export default function HoldingDetailScreen() {
  const {
    mint,
    isDemo: isDemoParam,
    wallet: walletParam,
  } = useLocalSearchParams<{
    mint: string;
    isDemo?: string;
    wallet?: string;
  }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { account, connect, sendRawTransaction } = useSeekerWallet();
  const {
    apiBaseUrl,
    outputMint,
    setOutputMint,
    sessionToken,
    isSessionVerified,
    signSession,
    pushToken,
  } = useExitGuard();

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [reviewedQuote, setReviewedQuote] = useState<ReviewedConfirmQuote | null>(null);
  const [isExecuting, setIsExecuting] = useState(false);
  const [isTogglingWatch, setIsTogglingWatch] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const mintStr = Array.isArray(mint) ? mint[0] : mint || '';
  const isDemoView =
    (Array.isArray(isDemoParam) ? isDemoParam[0] : isDemoParam) === '1';
  const demoWalletStr = Array.isArray(walletParam) ? walletParam[0] : walletParam || '';
  const queryWallet = isDemoView && demoWalletStr ? demoWalletStr : account?.address;

  const holdingQuery = useQuery({
    queryKey: ['holding', apiBaseUrl, mintStr, queryWallet ?? 'none', outputMint],
    enabled: Boolean(mintStr),
    queryFn: () =>
      fetchHoldingDetail(apiBaseUrl, mintStr, {
        walletPubkey: queryWallet,
        outputMint,
      }),
    retry: 1,
  });

  const holding = holdingQuery.data?.holding;

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const quoteExpiresAt = holding?.quoteExpiresAt ?? null;
  const quoteExpiresMs = quoteExpiresAt ? new Date(quoteExpiresAt).getTime() : null;
  const quoteSecondsLeft =
    quoteExpiresMs !== null ? Math.max(0, Math.ceil((quoteExpiresMs - nowMs) / 1000)) : null;
  const isQuoteExpired =
    holding?.status === 'executable' &&
    quoteSecondsLeft !== null &&
    quoteSecondsLeft === 0;

  const isReviewedExpired = Boolean(
    reviewedQuote && nowMs >= new Date(reviewedQuote.quoteExpiresAt).getTime()
  );

  // Auto-refresh at most once per expired quote timestamp so offline failures never loop
  const lastAutoRefreshedAt = useRef<string | null>(null);
  const { isFetching, refetch } = holdingQuery;
  useEffect(() => {
    if (
      isQuoteExpired &&
      quoteExpiresAt &&
      !isFetching &&
      lastAutoRefreshedAt.current !== quoteExpiresAt
    ) {
      lastAutoRefreshedAt.current = quoteExpiresAt;
      void refetch();
    }
  }, [isQuoteExpired, quoteExpiresAt, isFetching, refetch]);

  const handleToggleWatch = async () => {
    if (!holding) return;
    setErrorBanner(null);
    setStatusBanner(null);

    if (!account) {
      try {
        await connect();
      } catch (err) {
        if (!(err instanceof SeekerConnectError && err.code === 'cancelled')) {
          setErrorBanner(err instanceof Error ? err.message : 'Connect wallet first');
        }
        return;
      }
      return;
    }

    setIsTogglingWatch(true);
    try {
      let activeToken = sessionToken;
      if (!isSessionVerified || !activeToken) {
        const s = await signSession();
        activeToken = s.sessionToken;
      }

      if (holding.watch.isWatched) {
        await removeWatch(apiBaseUrl, {
          walletPubkey: account.address,
          mint: holding.mint,
          sessionToken: activeToken,
        });
        setStatusBanner(`Removed -20% pool watch for ${holding.symbol}.`);
      } else {
        const res = await registerWatch(apiBaseUrl, {
          walletPubkey: account.address,
          mint: holding.mint,
          sessionToken: activeToken,
          pushToken,
        });
        setStatusBanner(
          `Watching ${res.watch.poolName || holding.symbol} (-20% USD reserve threshold).`
        );
      }

      await queryClient.invalidateQueries({ queryKey: ['holding'] });
      await queryClient.invalidateQueries({ queryKey: ['scan'] });
    } catch (err) {
      if (!(err instanceof SeekerConnectError && err.code === 'cancelled')) {
        setErrorBanner(err instanceof Error ? err.message : 'Watch update failed');
      }
    } finally {
      setIsTogglingWatch(false);
    }
  };

  const openConfirmModal = () => {
    if (
      !holding ||
      !holding.minOutRaw ||
      !holding.quoteExpiresAt ||
      isQuoteExpired
    ) {
      return;
    }
    setErrorBanner(null);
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
    });
  };

  /**
   * Swap transaction is built & preflight-simulated ONLY after explicit Confirm tap.
   * Enforces the user's reviewed minOutRaw floor both server-side and client-side.
   */
  const handleConfirmExit = async () => {
    if (!reviewedQuote || !account || isReviewedExpired || isFetching) return;
    setIsExecuting(true);
    setErrorBanner(null);

    try {
      const built = await buildSwapTx(apiBaseUrl, {
        walletPubkey: account.address,
        inputMint: reviewedQuote.inputMint,
        outputMint: reviewedQuote.outputSymbol,
        amountRaw: reviewedQuote.spendableRaw,
        expectedMinOutRaw: reviewedQuote.minOutRaw,
        slippageBps: 150,
      });

      // Double-check client-side that the built transaction enforces >= reviewed floor
      if (BigInt(built.quote.minOutRaw) < BigInt(reviewedQuote.minOutRaw)) {
        setReviewedQuote(null);
        void refetch();
        setErrorBanner(
          'Rebuilt minimum received dropped below your reviewed floor. Quote refreshed — review before confirming.'
        );
        return;
      }

      const txBytes = toUint8Array(built.swapTransactionBase64);
      const signature = await sendRawTransaction(txBytes, {
        commitment: 'confirmed',
        maxRetries: 3,
      });

      setReviewedQuote(null);
      router.replace({
        pathname: '/receipt/[signature]',
        params: {
          signature,
          walletPubkey: account.address,
          inputMint: reviewedQuote.inputMint,
          inputSymbol: reviewedQuote.symbol,
          outputMint: reviewedQuote.outputSymbol,
          expectedOutUi: String(built.quote.expectedOutUi),
          ...(built.lastValidBlockHeight
            ? { lastValidBlockHeight: String(built.lastValidBlockHeight) }
            : {}),
          ...(built.txMessageHash ? { txMessageHash: built.txMessageHash } : {}),
        },
      });
    } catch (err) {
      setReviewedQuote(null);
      if (err instanceof SeekerConnectError && err.code === 'cancelled') {
        return;
      }
      if (err instanceof ApiError && err.code === 'QUOTE_MOVED_WORSE') {
        void refetch();
      }
      setErrorBanner(err instanceof Error ? err.message : 'Swap execution failed');
    } finally {
      setIsExecuting(false);
    }
  };

  const canExit =
    !isDemoView &&
    Boolean(account) &&
    Boolean(holding) &&
    Boolean(holding?.minOutRaw) &&
    BigInt(holding?.spendableRaw || '0') > 0n &&
    holding?.status === 'executable' &&
    !isQuoteExpired &&
    !isFetching;

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom']}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            tintColor="#34D399"
            refreshing={holdingQuery.isRefetching}
            onRefresh={() => void refetch()}
          />
        }
      >
        {holdingQuery.isLoading ? (
          <View style={styles.centerBox}>
            <ActivityIndicator color="#34D399" size="large" />
            <Text style={styles.helperText}>
              Loading CoinGecko market data &amp; fresh Jupiter quote...
            </Text>
          </View>
        ) : holdingQuery.error || !holding ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>
              {holdingQuery.error instanceof Error
                ? holdingQuery.error.message
                : 'Unable to load holding details'}
            </Text>
            <Pressable style={styles.secondaryBtn} onPress={() => void refetch()}>
              <Text style={styles.secondaryBtnText}>Retry</Text>
            </Pressable>
          </View>
        ) : (
          <>
            {/* Token Header + Output Toggle */}
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <View>
                  <Text style={styles.symbolTitle}>{holding.symbol}</Text>
                  <Text style={styles.nameSubtitle}>{holding.name}</Text>
                  <Text style={styles.monoText}>
                    {formatShortAddress(holding.mint, 6)}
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

              <View style={styles.balanceRow}>
                <Text style={styles.metricLabel}>
                  {isDemoView
                    ? 'Demo Wallet Balance (Read-Only)'
                    : 'Connected Spendable Balance'}
                </Text>
                <Text style={styles.balanceValue}>
                  {isDemoView || account
                    ? formatTokenAmount(holding.spendableUi, holding.symbol)
                    : 'Wallet not connected (0)'}
                </Text>
              </View>
            </View>

            {/* Position-Sized Exit Truth Card */}
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.cardTitle}>Position-Sized Exit Truth</Text>
                {quoteSecondsLeft !== null ? (
                  <Pressable onPress={() => void refetch()} disabled={isFetching}>
                    <Text style={styles.quoteTimer}>
                      {isQuoteExpired
                        ? isFetching
                          ? 'Quote expired — refreshing...'
                          : 'Quote expired — tap to refresh'
                        : `Quote TTL ${quoteSecondsLeft}s`}
                    </Text>
                  </Pressable>
                ) : null}
              </View>

              <View style={styles.truthGrid}>
                <View style={styles.truthBox}>
                  <Text style={styles.metricLabel}>1. CoinGecko Reference</Text>
                  <Text style={styles.truthValue}>
                    {holding.referenceValueUsd !== null
                      ? formatUsd(holding.referenceValueUsd)
                      : formatUsd(holding.referencePriceUsd)}
                  </Text>
                  <Text style={styles.subValue}>
                    {holding.referencePriceUsd !== null
                      ? `${formatUsd(holding.referencePriceUsd)} / token`
                      : 'Missing reference price'}
                  </Text>
                </View>

                <View style={styles.truthBox}>
                  <Text style={styles.metricLabel}>2. Full-Position Quote</Text>
                  <Text style={styles.truthValue}>
                    {holding.executableOutUi !== null
                      ? formatTokenAmount(holding.executableOutUi, holding.outputSymbol)
                      : '—'}
                  </Text>
                  <Text style={styles.subValue}>
                    {holding.executableValueUsd !== null
                      ? `≈ ${formatUsd(holding.executableValueUsd)}`
                      : holding.statusReason || holding.status}
                  </Text>
                </View>
              </View>

              <View style={styles.minReceivedRow}>
                <Text style={styles.metricLabel}>
                  3. Minimum {holding.outputSymbol} Received
                </Text>
                <Text style={styles.minValue}>
                  {holding.minOutRaw
                    ? formatExactRawTokenAmount(holding.minOutRaw, 6, holding.outputSymbol)
                    : '—'}
                </Text>
              </View>

              {describeExitGap(holding.exitGapPct) ? (
                <View style={styles.gapAlertBox}>
                  <Text style={styles.gapAlertText}>
                    {describeExitGap(holding.exitGapPct)}
                  </Text>
                </View>
              ) : null}

              {holding.routeLabels.length > 0 ? (
                <Text style={styles.helperText}>
                  Route: {holding.routeLabels.join(' → ')} · Quotes are estimates until
                  executed on-chain.
                </Text>
              ) : null}
            </View>

            {/* Pinned Pool Reserve & Watch Card */}
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.cardTitle}>Pinned Pool Reserve Watch (-20%)</Text>
                <Pressable
                  style={[
                    styles.watchBtn,
                    holding.watch.isWatched ? styles.watchBtnActive : styles.watchBtnIdle,
                  ]}
                  onPress={() => void handleToggleWatch()}
                  disabled={isTogglingWatch}
                >
                  <Text
                    style={
                      holding.watch.isWatched
                        ? styles.watchBtnTextActive
                        : styles.watchBtnTextIdle
                    }
                  >
                    {isTogglingWatch
                      ? 'Saving...'
                      : holding.watch.isWatched
                        ? 'Watching ✓'
                        : 'Watch -20%'}
                  </Text>
                </Pressable>
              </View>

              {holding.pinnedPool ? (
                <>
                  <Text style={styles.poolName}>
                    {holding.pinnedPool.poolName || 'Primary Pool'} (
                    {formatShortAddress(holding.pinnedPool.poolAddress)})
                  </Text>
                  {holding.pinnedPool.baselineResetReason ? (
                    <Text style={styles.gapAlertText}>
                      {holding.pinnedPool.baselineResetReason}
                    </Text>
                  ) : null}
                  <View style={styles.truthGrid}>
                    <View style={styles.truthBox}>
                      <Text style={styles.metricLabel}>Current USD Reserve</Text>
                      <Text style={styles.truthValue}>
                        {formatUsd(holding.pinnedPool.currentReserveUsd)}
                      </Text>
                      <Text style={styles.subValue}>
                        Checked {formatTimestamp(holding.pinnedPool.lastCheckedAt)}
                      </Text>
                    </View>
                    <View style={styles.truthBox}>
                      <Text style={styles.metricLabel}>Baseline Reserve</Text>
                      <Text style={styles.truthValue}>
                        {formatUsd(holding.pinnedPool.baselineReserveUsd)}
                      </Text>
                      <Text style={styles.subValue}>
                        Since {formatTimestamp(holding.pinnedPool.baselineAt)}
                      </Text>
                    </View>
                  </View>

                  {holding.pinnedPool.reserveChangePct !== null ? (
                    <Text style={styles.helperText}>
                      This pool&apos;s USD reserve changed by{' '}
                      {holding.pinnedPool.reserveChangePct.toFixed(1)}% since{' '}
                      {formatTimestamp(holding.pinnedPool.baselineAt)}.
                    </Text>
                  ) : null}

                  {holding.reserveHistory.length > 0 ? (
                    <View style={styles.historyList}>
                      <Text style={styles.metricLabel}>
                        Recent Reserve Snapshots ({holding.reserveHistory.length})
                      </Text>
                      {holding.reserveHistory
                        .slice(-5)
                        .reverse()
                        .map((snap, idx) => (
                          <View
                            key={`${snap.capturedAt}-${idx}`}
                            style={styles.historyRow}
                          >
                            <Text style={styles.historyTime}>
                              {formatTimestamp(snap.capturedAt)}
                            </Text>
                            <Text style={styles.historyVal}>
                              {formatUsd(snap.reserveUsd)}
                            </Text>
                          </View>
                        ))}
                    </View>
                  ) : null}
                </>
              ) : (
                <Text style={styles.helperText}>
                  No CoinGecko liquidity pool pinned yet for this mint.
                </Text>
              )}
            </View>

            {statusBanner ? (
              <View style={styles.infoBanner}>
                <Text style={styles.infoBannerText}>{statusBanner}</Text>
              </View>
            ) : null}

            {errorBanner ? (
              <View style={styles.errorCard}>
                <Text style={styles.errorText}>{errorBanner}</Text>
              </View>
            ) : null}

            {/* 1-Tap Exit CTA */}
            {isDemoView ? (
              <View style={styles.card}>
                <Text style={styles.helperText}>
                  Viewing Demo Wallet read-only quote. Connect a funded wallet holding{' '}
                  {holding.symbol} to execute a live mainnet exit.
                </Text>
                {!account ? (
                  <Pressable style={styles.primaryBtn} onPress={() => void connect()}>
                    <Text style={styles.primaryBtnText}>Connect Wallet</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : !account ? (
              <Pressable style={styles.primaryBtn} onPress={() => void connect()}>
                <Text style={styles.primaryBtnText}>
                  Connect Wallet to Exit Position
                </Text>
              </Pressable>
            ) : BigInt(holding.spendableRaw || '0') === 0n ? (
              <View style={styles.card}>
                <Text style={styles.helperText}>
                  Connected wallet holds 0 spendable {holding.symbol}. Connect a funded
                  wallet holding {holding.symbol} to execute a mainnet exit.
                </Text>
              </View>
            ) : (
              <Pressable
                style={[styles.primaryBtn, !canExit && styles.disabledBtn]}
                disabled={!canExit}
                onPress={openConfirmModal}
                testID="open-exit-confirm"
              >
                <Text style={styles.primaryBtnText}>
                  {canExit
                    ? `Exit 100% ${holding.symbol} → ${holding.outputSymbol}`
                    : isQuoteExpired
                      ? 'Quote Expired — Tap Timer Above to Refresh'
                      : holding.statusReason || 'Quote Unavailable'}
                </Text>
              </Pressable>
            )}

            <CoinGeckoAttribution compact />
          </>
        )}
      </ScrollView>

      {/* Pre-Sign Confirmation Sheet (bound to snapshotted reviewed quote) */}
      <Modal
        visible={Boolean(reviewedQuote)}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (!isExecuting) setReviewedQuote(null);
        }}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Confirm Mainnet Exit</Text>
            <Text style={styles.helperText}>
              Transaction is built and preflight-simulated right after you tap Confirm,
              enforcing at least your reviewed minimum received.
            </Text>

            {reviewedQuote ? (
              <View style={styles.modalDetails}>
                <View style={styles.rowBetween}>
                  <Text style={styles.metricLabel}>Selling (100% spendable)</Text>
                  <Text style={styles.minValue}>
                    {formatTokenAmount(reviewedQuote.spendableUi, reviewedQuote.symbol)}
                  </Text>
                </View>
                <View style={styles.rowBetween}>
                  <Text style={styles.metricLabel}>Estimated Output</Text>
                  <Text style={styles.minValue}>
                    {formatTokenAmount(
                      reviewedQuote.executableOutUi,
                      reviewedQuote.outputSymbol
                    )}
                  </Text>
                </View>
                <View style={styles.rowBetween}>
                  <Text style={styles.metricLabel}>Minimum Received (1.5% slip)</Text>
                  <Text style={styles.minValue}>
                    {formatExactRawTokenAmount(
                      reviewedQuote.minOutRaw,
                      6,
                      reviewedQuote.outputSymbol
                    )}
                  </Text>
                </View>
                <View style={styles.rowBetween}>
                  <Text style={styles.metricLabel}>Platform / Priority Fee Cap</Text>
                  <Text style={styles.minValue}>0 bps · ≤ 0.001 SOL</Text>
                </View>
              </View>
            ) : null}

            {isReviewedExpired ? (
              <Text style={styles.errorText}>
                Reviewed quote expired. Close and refresh before confirming.
              </Text>
            ) : null}

            <View style={styles.buttonRow}>
              <Pressable
                style={[styles.outlineBtn, styles.flexBtn]}
                disabled={isExecuting}
                onPress={() => setReviewedQuote(null)}
              >
                <Text style={styles.outlineBtnText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[
                  styles.primaryBtn,
                  styles.flexBtn,
                  (isExecuting || isReviewedExpired || isFetching) && styles.disabledBtn,
                ]}
                disabled={isExecuting || isReviewedExpired || isFetching}
                onPress={() => void handleConfirmExit()}
                testID="confirm-exit-sign"
              >
                {isExecuting ? (
                  <ActivityIndicator color="#04140D" size="small" />
                ) : (
                  <Text style={styles.primaryBtnText}>Confirm &amp; Sign</Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#070C17' },
  content: { padding: 16, gap: 14, paddingBottom: 32 },
  centerBox: { padding: 36, alignItems: 'center', gap: 12 },
  card: {
    backgroundColor: '#0E1729',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#1E2D4A',
    padding: 14,
    gap: 10,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  symbolTitle: { color: '#F8FAFC', fontSize: 22, fontWeight: '800' },
  nameSubtitle: { color: '#94A3B8', fontSize: 13 },
  monoText: { color: '#64748B', fontSize: 11, fontFamily: 'monospace', marginTop: 2 },
  outputToggle: {
    flexDirection: 'row',
    backgroundColor: '#08101F',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#1D2B44',
    padding: 3,
  },
  togglePill: { paddingVertical: 6, paddingHorizontal: 11, borderRadius: 7 },
  togglePillActive: { backgroundColor: '#34D399' },
  togglePillText: { color: '#94A3B8', fontSize: 12, fontWeight: '700' },
  togglePillTextActive: { color: '#04140D' },
  balanceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#1A2740',
  },
  balanceValue: { color: '#E2E8F0', fontSize: 14, fontWeight: '700' },
  cardTitle: { color: '#F1F5F9', fontSize: 15, fontWeight: '700' },
  quoteTimer: { color: '#94A3B8', fontSize: 11, fontWeight: '600' },
  truthGrid: { flexDirection: 'row', gap: 10 },
  truthBox: {
    flex: 1,
    backgroundColor: '#08101F',
    borderRadius: 10,
    padding: 10,
    gap: 3,
  },
  metricLabel: { color: '#7D90B2', fontSize: 11, fontWeight: '600' },
  truthValue: { color: '#F8FAFC', fontSize: 16, fontWeight: '800' },
  subValue: { color: '#94A3B8', fontSize: 11 },
  minReceivedRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#08101F',
    borderRadius: 10,
    padding: 10,
  },
  minValue: { color: '#F1F5F9', fontSize: 14, fontWeight: '700' },
  gapAlertBox: {
    backgroundColor: '#2B1F0C',
    borderColor: '#664B1C',
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
  },
  gapAlertText: { color: '#FCD34D', fontSize: 13, fontWeight: '700' },
  helperText: { color: '#94A3B8', fontSize: 12, lineHeight: 17 },
  watchBtn: { borderRadius: 999, paddingVertical: 6, paddingHorizontal: 12 },
  watchBtnIdle: { backgroundColor: '#172542', borderWidth: 1, borderColor: '#2A3F68' },
  watchBtnActive: { backgroundColor: '#133529', borderWidth: 1, borderColor: '#34D399' },
  watchBtnTextIdle: { color: '#E2E8F0', fontSize: 12, fontWeight: '700' },
  watchBtnTextActive: { color: '#34D399', fontSize: 12, fontWeight: '700' },
  poolName: { color: '#CBD5E1', fontSize: 13, fontWeight: '600' },
  historyList: { gap: 4, paddingTop: 4 },
  historyRow: { flexDirection: 'row', justifyContent: 'space-between' },
  historyTime: { color: '#64748B', fontSize: 11 },
  historyVal: { color: '#CBD5E1', fontSize: 11, fontWeight: '600' },
  primaryBtn: {
    backgroundColor: '#34D399',
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { color: '#04140D', fontSize: 15, fontWeight: '800' },
  secondaryBtn: {
    backgroundColor: '#172542',
    borderRadius: 10,
    paddingVertical: 11,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  secondaryBtnText: { color: '#E2E8F0', fontSize: 13, fontWeight: '700' },
  outlineBtn: {
    borderWidth: 1,
    borderColor: '#2E3F5E',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  outlineBtnText: { color: '#CBD5E1', fontSize: 14, fontWeight: '700' },
  disabledBtn: { opacity: 0.45 },
  infoBanner: {
    backgroundColor: '#0F2A22',
    borderColor: '#1E5A46',
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
  },
  infoBannerText: { color: '#6EE7B7', fontSize: 13 },
  errorCard: {
    backgroundColor: '#2B1218',
    borderColor: '#692533',
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 10,
  },
  errorText: { color: '#FDA4AF', fontSize: 13 },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 15, 0.8)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: '#0E1729',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: 1,
    borderColor: '#26395E',
    padding: 20,
    gap: 14,
  },
  modalTitle: { color: '#F8FAFC', fontSize: 19, fontWeight: '800' },
  modalDetails: {
    backgroundColor: '#08101F',
    borderRadius: 12,
    padding: 12,
    gap: 8,
  },
  buttonRow: { flexDirection: 'row', gap: 10 },
  flexBtn: { flex: 1 },
});
