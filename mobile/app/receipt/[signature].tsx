import { useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useExitGuard } from '@/components/exitguard-provider';
import { verifySwapReceipt } from '@/lib/api';
import {
  formatExactRawTokenAmount,
  formatShortAddress,
  formatTokenAmount,
} from '@/lib/format';
import type { OutputMintSymbol } from '@/lib/types';

const MAX_POLL_DURATION_MS = 75_000;

export default function ReceiptScreen() {
  const params = useLocalSearchParams<{
    signature: string;
    walletPubkey: string;
    inputMint: string;
    inputSymbol?: string;
    outputMint?: string;
    expectedOutUi?: string;
    lastValidBlockHeight?: string;
    txMessageHash?: string;
  }>();
  const router = useRouter();
  const { apiBaseUrl } = useExitGuard();

  const signature = Array.isArray(params.signature)
    ? params.signature[0]
    : params.signature || '';
  const walletPubkey = Array.isArray(params.walletPubkey)
    ? params.walletPubkey[0]
    : params.walletPubkey || '';
  const inputMint = Array.isArray(params.inputMint)
    ? params.inputMint[0]
    : params.inputMint || '';
  const outputMint: OutputMintSymbol =
    String(params.outputMint || 'USDC').toUpperCase() === 'SKR' ? 'SKR' : 'USDC';
  const lastValidBlockHeight = params.lastValidBlockHeight
    ? Number(params.lastValidBlockHeight)
    : null;
  const txMessageHash = Array.isArray(params.txMessageHash)
    ? params.txMessageHash[0]
    : params.txMessageHash || null;

  const [pollStartedAt, setPollStartedAt] = useState(() => Date.now());
  const [nowMs, setNowMs] = useState(() => Date.now());

  const pollTimedOut = nowMs - pollStartedAt >= MAX_POLL_DURATION_MS;

  const verifyQuery = useQuery({
    queryKey: [
      'verify-receipt',
      apiBaseUrl,
      signature,
      walletPubkey,
      inputMint,
      outputMint,
    ],
    enabled: Boolean(signature && walletPubkey && inputMint),
    queryFn: () =>
      verifySwapReceipt(apiBaseUrl, {
        signature,
        walletPubkey,
        inputMint,
        outputMint,
        lastValidBlockHeight:
          lastValidBlockHeight && Number.isFinite(lastValidBlockHeight)
            ? lastValidBlockHeight
            : null,
        txMessageHash,
      }),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      if (status && status !== 'pending') return false;
      if (Date.now() - pollStartedAt >= MAX_POLL_DURATION_MS) return false;
      return 2500;
    },
  });

  const data = verifyQuery.data;

  useEffect(() => {
    if (data?.status && data.status !== 'pending') return;
    const id = setInterval(() => setNowMs(Date.now()), 2500);
    return () => clearInterval(id);
  }, [data?.status]);

  const timedOutPending = data?.status === 'pending' && pollTimedOut;

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom']}>
      <Stack.Screen
        options={{
          title:
            data?.status === 'confirmed'
              ? 'Verified Exit Receipt'
              : 'Exit Receipt',
        }}
      />
      <ScrollView contentContainerStyle={styles.content}>
        {verifyQuery.isLoading || data?.status === 'pending' ? (
          <View style={styles.card}>
            {!timedOutPending ? (
              <ActivityIndicator color="#34D399" size="large" />
            ) : null}
            <Text style={styles.title}>
              {timedOutPending
                ? 'Still Waiting for On-Chain Confirmation'
                : 'Confirming On-Chain Settlement...'}
            </Text>
            <Text style={styles.helperText}>
              ExitGuard only reports success after verifying confirmed Solana RPC
              status and recipient {outputMint} post-balance delta.
            </Text>
            <Text style={styles.mono}>{formatShortAddress(signature, 10)}</Text>
            {timedOutPending ? (
              <>
                <Pressable
                  style={styles.secondaryBtn}
                  onPress={() => {
                    const t = Date.now();
                    setPollStartedAt(t);
                    setNowMs(t);
                    void verifyQuery.refetch();
                  }}
                >
                  <Text style={styles.secondaryBtnText}>Check Again</Text>
                </Pressable>
                <Pressable
                  style={styles.outlineBtn}
                  onPress={() =>
                    void Linking.openURL(`https://solscan.io/tx/${signature}`)
                  }
                >
                  <Text style={styles.outlineBtnText}>Inspect on Solscan</Text>
                </Pressable>
              </>
            ) : null}
          </View>
        ) : data?.status === 'expired' ? (
          <View style={styles.warnCard}>
            <Text style={styles.warnTitle}>Transaction Expired Without Landing</Text>
            <Text style={styles.warnText}>
              {data.reason ||
                'Blockhash expired before confirmation. Safe to return and request a fresh quote.'}
            </Text>
            <Pressable
              style={styles.secondaryBtn}
              onPress={() => void Linking.openURL(data.explorerUrl)}
            >
              <Text style={styles.secondaryBtnText}>Check Signature on Solscan</Text>
            </Pressable>
          </View>
        ) : data?.status === 'unverified' ? (
          <View style={styles.warnCard}>
            <Text style={styles.warnTitle}>Receipt Could Not Be Verified</Text>
            <Text style={styles.warnText}>
              {data.reason ||
                'Confirmed transaction did not match expected wallet exit balance deltas.'}
            </Text>
            <Pressable
              style={styles.secondaryBtn}
              onPress={() => void Linking.openURL(data.explorerUrl)}
            >
              <Text style={styles.secondaryBtnText}>Inspect Transaction on Solscan</Text>
            </Pressable>
          </View>
        ) : data?.status === 'failed' ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorTitle}>Transaction Failed On-Chain</Text>
            <Text style={styles.errorText}>
              {JSON.stringify(data.err ?? 'Execution failed')}
            </Text>
            <Pressable
              style={styles.outlineBtn}
              onPress={() => void Linking.openURL(data.explorerUrl)}
            >
              <Text style={styles.outlineBtnText}>Inspect on Solscan</Text>
            </Pressable>
          </View>
        ) : data?.status === 'confirmed' ? (
          <View style={styles.card}>
            <View style={styles.verifiedPill}>
              <Text style={styles.verifiedPillText}>
                On-Chain Balance Delta Verified ✓
              </Text>
            </View>
            <Text style={styles.creditedLabel}>Actual Credited {data.outputSymbol}</Text>
            <Text style={styles.creditedAmount}>
              {formatExactRawTokenAmount(
                data.creditedRaw,
                data.outputDecimals ?? 6,
                data.outputSymbol
              )}
            </Text>
            {params.expectedOutUi ? (
              <Text style={styles.helperText}>
                Quoted estimate was{' '}
                {formatTokenAmount(Number(params.expectedOutUi), data.outputSymbol)}.
              </Text>
            ) : null}

            <View style={styles.metaBox}>
              <View style={styles.rowBetween}>
                <Text style={styles.metaLabel}>Slot</Text>
                <Text style={styles.metaValue}>{data.slot ?? '—'}</Text>
              </View>
              <View style={styles.rowBetween}>
                <Text style={styles.metaLabel}>Signature</Text>
                <Text style={styles.mono}>{formatShortAddress(data.signature, 8)}</Text>
              </View>
            </View>

            <Pressable
              style={styles.secondaryBtn}
              onPress={() => void Linking.openURL(data.explorerUrl)}
            >
              <Text style={styles.secondaryBtnText}>View Verified Tx on Solscan</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>
              {verifyQuery.error instanceof Error
                ? verifyQuery.error.message
                : 'Unable to verify transaction'}
            </Text>
          </View>
        )}

        <Pressable style={styles.primaryBtn} onPress={() => router.replace('/')}>
          <Text style={styles.primaryBtnText}>Back to Holdings</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#070C17' },
  content: { padding: 16, gap: 16 },
  card: {
    backgroundColor: '#0E1729',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#1E2D4A',
    padding: 20,
    gap: 12,
    alignItems: 'center',
  },
  title: { color: '#F8FAFC', fontSize: 18, fontWeight: '800', textAlign: 'center' },
  helperText: { color: '#94A3B8', fontSize: 13, textAlign: 'center', lineHeight: 18 },
  mono: { color: '#CBD5E1', fontSize: 12, fontFamily: 'monospace' },
  verifiedPill: {
    backgroundColor: '#133529',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  verifiedPillText: { color: '#34D399', fontSize: 12, fontWeight: '800' },
  creditedLabel: { color: '#94A3B8', fontSize: 13, fontWeight: '600', marginTop: 4 },
  creditedAmount: { color: '#34D399', fontSize: 30, fontWeight: '800' },
  metaBox: {
    width: '100%',
    backgroundColor: '#08101F',
    borderRadius: 12,
    padding: 12,
    gap: 8,
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  metaLabel: { color: '#7D90B2', fontSize: 12 },
  metaValue: { color: '#E2E8F0', fontSize: 12, fontWeight: '700' },
  primaryBtn: {
    backgroundColor: '#34D399',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#04140D', fontSize: 15, fontWeight: '800' },
  secondaryBtn: {
    width: '100%',
    backgroundColor: '#172542',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  secondaryBtnText: { color: '#E2E8F0', fontSize: 13, fontWeight: '700' },
  outlineBtn: {
    borderWidth: 1,
    borderColor: '#692533',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  outlineBtnText: { color: '#FDA4AF', fontSize: 13, fontWeight: '700' },
  warnCard: {
    backgroundColor: '#2B1F0C',
    borderColor: '#664B1C',
    borderWidth: 1,
    borderRadius: 14,
    padding: 18,
    gap: 10,
    alignItems: 'center',
  },
  warnTitle: { color: '#FCD34D', fontSize: 17, fontWeight: '800', textAlign: 'center' },
  warnText: { color: '#FDE68A', fontSize: 13, textAlign: 'center', lineHeight: 18 },
  errorCard: {
    backgroundColor: '#2B1218',
    borderColor: '#692533',
    borderWidth: 1,
    borderRadius: 14,
    padding: 18,
    gap: 10,
    alignItems: 'center',
  },
  errorTitle: { color: '#FDA4AF', fontSize: 17, fontWeight: '800' },
  errorText: { color: '#FECDD3', fontSize: 13, textAlign: 'center' },
});
