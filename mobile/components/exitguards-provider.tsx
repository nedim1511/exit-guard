import AsyncStorage from '@react-native-async-storage/async-storage';
import { fromUint8Array } from 'js-base64';
import React, {
  createContext,
  PropsWithChildren,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { useSeekerWallet } from '@/components/seeker-wallet-provider';
import {
  DEFAULT_API_BASE_URL,
  SAMPLE_DEEP_LINK_MINT,
  SAMPLE_DEMO_WALLET,
} from '@/constants/app-config';
import {
  requestAuthChallenge,
  sendRemoteTestPush,
  verifyAuthSession,
} from '@/lib/api';
import {
  initializeNotificationsAndPushToken,
  NotificationPermissionState,
  scheduleLocalTestAlert,
} from '@/lib/notifications';
import type { OutputMintSymbol } from '@/lib/types';

const STORAGE_API_URL = 'exitguards.apiBaseUrl';
const STORAGE_SESSION = 'exitguards.session';

interface StoredSession {
  apiBaseUrl: string;
  walletPubkey: string;
  sessionToken: string;
  verifiedAt: string;
}

export interface ExitGuardsContextValue {
  apiBaseUrl: string;
  setApiBaseUrl: (next: string) => Promise<void>;
  outputMint: OutputMintSymbol;
  setOutputMint: (next: OutputMintSymbol) => void;
  demoMode: boolean;
  setDemoMode: (next: boolean) => void;
  sessionToken: string | null;
  verifiedWallet: string | null;
  verifiedAt: string | null;
  isSessionVerified: boolean;
  isSigningSession: boolean;
  signSession: () => Promise<StoredSession>;
  clearSession: () => Promise<void>;
  notificationPermission: NotificationPermissionState;
  pushToken: string | null;
  pushStatusMessage: string;
  refreshPushSetup: () => Promise<void>;
  triggerLocalTestAlert: (opts?: {
    mint?: string;
    symbol?: string;
    isDemo?: boolean;
    wallet?: string;
  }) => Promise<string>;
  triggerRemoteTestAlert: (mint?: string) => Promise<{
    sent: boolean;
    provider: string;
    reason?: string;
    messageId?: string;
  }>;
}

const ExitGuardsContext = createContext<ExitGuardsContextValue>(
  {} as ExitGuardsContextValue
);

export function useExitGuards() {
  return useContext(ExitGuardsContext);
}

export function ExitGuardsProvider({ children }: PropsWithChildren) {
  const { account, isRestoring, signMessages } = useSeekerWallet();

  const [apiBaseUrl, setApiBaseUrlState] = useState(DEFAULT_API_BASE_URL);
  const [outputMint, setOutputMint] = useState<OutputMintSymbol>('USDC');
  const [demoMode, setDemoMode] = useState(false);
  const [session, setSession] = useState<StoredSession | null>(null);
  const [isSigningSession, setIsSigningSession] = useState(false);

  const [notificationPermission, setNotificationPermission] =
    useState<NotificationPermissionState>('unknown');
  const [pushToken, setPushToken] = useState<string | null>(null);
  const [pushStatusMessage, setPushStatusMessage] = useState(
    'Notification channel ready; tap Test Alert or Enable Alerts.'
  );

  // 1. Hydrate local storage independently so a blocked permission dialog never stalls hydration.
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [savedUrl, savedSessionRaw] = await Promise.all([
          AsyncStorage.getItem(STORAGE_API_URL),
          AsyncStorage.getItem(STORAGE_SESSION),
        ]);
        if (!active) return;
        if (savedUrl && (__DEV__ || process.env.EXPO_PUBLIC_ALLOW_URL_SWITCH === 'true')) {
          setApiBaseUrlState(savedUrl);
        }
        if (savedSessionRaw) {
          const parsed = JSON.parse(savedSessionRaw) as StoredSession;
          if (parsed?.sessionToken && parsed?.walletPubkey && parsed?.apiBaseUrl) {
            setSession(parsed);
          }
        }
      } catch {
        // Ignore storage hydration errors
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // 2. Initialize notification channel + optional FCM push token separately.
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const pushRes = await initializeNotificationsAndPushToken();
        if (!active) return;
        setNotificationPermission(pushRes.permission);
        setPushToken(pushRes.pushToken);
        setPushStatusMessage(pushRes.statusMessage);
      } catch {
        // Non-fatal
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const refreshPushSetup = useCallback(async () => {
    const res = await initializeNotificationsAndPushToken();
    setNotificationPermission(res.permission);
    setPushToken(res.pushToken);
    setPushStatusMessage(res.statusMessage);
  }, []);

  const clearSession = useCallback(async () => {
    setSession(null);
    await AsyncStorage.removeItem(STORAGE_SESSION).catch(() => {});
  }, []);

  // Bind session strictly to BOTH (apiBaseUrl, walletPubkey).
  const activeSession =
    account &&
    session &&
    session.walletPubkey === account.address &&
    session.apiBaseUrl === apiBaseUrl
      ? session
      : null;

  // Only prune persisted session once SeekerConnect.restore() has settled and wallet/origin mismatches.
  useEffect(() => {
    if (isRestoring || !session) return;
    const mismatchWallet = account && session.walletPubkey !== account.address;
    const mismatchOrigin = session.apiBaseUrl !== apiBaseUrl;
    if (mismatchWallet || mismatchOrigin) {
      void AsyncStorage.removeItem(STORAGE_SESSION).catch(() => {});
    }
  }, [account, apiBaseUrl, isRestoring, session]);

  const setApiBaseUrl = useCallback(
    async (next: string) => {
      const cleaned = next.trim().replace(/\/+$/, '');
      setApiBaseUrlState(cleaned);
      setSession(null);
      await Promise.all([
        AsyncStorage.setItem(STORAGE_API_URL, cleaned).catch(() => {}),
        AsyncStorage.removeItem(STORAGE_SESSION).catch(() => {}),
      ]);
    },
    []
  );

  const signSession = useCallback(async () => {
    if (!account) {
      throw new Error('Connect a wallet first before signing session verification.');
    }
    setIsSigningSession(true);
    try {
      const challenge = await requestAuthChallenge(apiBaseUrl, account.address);
      const messageBytes = new TextEncoder().encode(challenge.message);
      const signedBytes = await signMessages(messageBytes);
      const signatureBase64 = fromUint8Array(signedBytes);

      const verified = await verifyAuthSession(apiBaseUrl, {
        walletPubkey: account.address,
        nonce: challenge.nonce,
        signatureBase64,
        pushToken,
      });

      const nextSession: StoredSession = {
        apiBaseUrl,
        walletPubkey: verified.walletPubkey,
        sessionToken: verified.sessionToken,
        verifiedAt: verified.verifiedAt,
      };
      setSession(nextSession);
      await AsyncStorage.setItem(STORAGE_SESSION, JSON.stringify(nextSession));
      return nextSession;
    } finally {
      setIsSigningSession(false);
    }
  }, [account, apiBaseUrl, pushToken, signMessages]);

  const triggerLocalTestAlert = useCallback(
    async (opts?: {
      mint?: string;
      symbol?: string;
      isDemo?: boolean;
      wallet?: string;
    }) => {
      const targetMint = opts?.mint || SAMPLE_DEEP_LINK_MINT;
      const useDemo = opts?.isDemo ?? (demoMode || !account);
      const targetWallet =
        opts?.wallet || (useDemo ? SAMPLE_DEMO_WALLET : account?.address);
      const id = await scheduleLocalTestAlert({
        mint: targetMint,
        symbol: opts?.symbol,
        isDemo: useDemo,
        wallet: targetWallet,
      });
      await refreshPushSetup();
      return id;
    },
    [account, demoMode, refreshPushSetup]
  );

  const triggerRemoteTestAlert = useCallback(
    async (mint?: string) => {
      const targetMint = mint || SAMPLE_DEEP_LINK_MINT;
      return sendRemoteTestPush(apiBaseUrl, {
        walletPubkey: account?.address,
        mint: targetMint,
        sessionToken: activeSession?.sessionToken ?? null,
      });
    },
    [account?.address, activeSession?.sessionToken, apiBaseUrl]
  );

  const isSessionVerified = Boolean(activeSession);

  const value = useMemo<ExitGuardsContextValue>(
    () => ({
      apiBaseUrl,
      setApiBaseUrl,
      outputMint,
      setOutputMint,
      demoMode: demoMode || !account,
      setDemoMode,
      sessionToken: activeSession?.sessionToken ?? null,
      verifiedWallet: activeSession?.walletPubkey ?? null,
      verifiedAt: activeSession?.verifiedAt ?? null,
      isSessionVerified,
      isSigningSession,
      signSession,
      clearSession,
      notificationPermission,
      pushToken,
      pushStatusMessage,
      refreshPushSetup,
      triggerLocalTestAlert,
      triggerRemoteTestAlert,
    }),
    [
      account,
      activeSession,
      apiBaseUrl,
      clearSession,
      demoMode,
      isSessionVerified,
      isSigningSession,
      notificationPermission,
      outputMint,
      pushStatusMessage,
      pushToken,
      refreshPushSetup,
      setApiBaseUrl,
      signSession,
      triggerLocalTestAlert,
      triggerRemoteTestAlert,
    ]
  );

  return (
    <ExitGuardsContext.Provider value={value}>{children}</ExitGuardsContext.Provider>
  );
}
