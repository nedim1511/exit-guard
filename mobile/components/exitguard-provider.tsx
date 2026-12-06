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
import { DEFAULT_API_BASE_URL, SAMPLE_DEEP_LINK_MINT } from '@/constants/app-config';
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

const STORAGE_API_URL = 'exitguard.apiBaseUrl';
const STORAGE_SESSION = 'exitguard.session';

interface StoredSession {
  walletPubkey: string;
  sessionToken: string;
  verifiedAt: string;
}

export interface ExitGuardContextValue {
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
  triggerLocalTestAlert: (mint?: string, symbol?: string) => Promise<string>;
  triggerRemoteTestAlert: (mint?: string) => Promise<{
    sent: boolean;
    provider: string;
    reason?: string;
    messageId?: string;
  }>;
}

const ExitGuardContext = createContext<ExitGuardContextValue>(
  {} as ExitGuardContextValue
);

export function useExitGuard() {
  return useContext(ExitGuardContext);
}

export function ExitGuardProvider({ children }: PropsWithChildren) {
  const { account, signMessages } = useSeekerWallet();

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

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [savedUrl, savedSessionRaw, pushRes] = await Promise.all([
          AsyncStorage.getItem(STORAGE_API_URL),
          AsyncStorage.getItem(STORAGE_SESSION),
          initializeNotificationsAndPushToken(),
        ]);
        if (!active) return;
        if (savedUrl) {
          setApiBaseUrlState(savedUrl);
        }
        if (savedSessionRaw) {
          const parsed = JSON.parse(savedSessionRaw) as StoredSession;
          if (parsed?.sessionToken && parsed?.walletPubkey) {
            setSession(parsed);
          }
        }
        setNotificationPermission(pushRes.permission);
        setPushToken(pushRes.pushToken);
        setPushStatusMessage(pushRes.statusMessage);
      } catch {
        // Ignore hydration errors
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

  // Derived active session so changing wallets never requires synchronous setState in an effect
  const activeSession =
    account && session && session.walletPubkey === account.address
      ? session
      : null;

  useEffect(() => {
    if (session && (!account || session.walletPubkey !== account.address)) {
      void AsyncStorage.removeItem(STORAGE_SESSION).catch(() => {});
    }
  }, [account, session]);

  const setApiBaseUrl = useCallback(async (next: string) => {
    const cleaned = next.trim().replace(/\/+$/, '');
    setApiBaseUrlState(cleaned);
    await AsyncStorage.setItem(STORAGE_API_URL, cleaned).catch(() => {});
  }, []);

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
    async (mint?: string, symbol?: string) => {
      const targetMint = mint || SAMPLE_DEEP_LINK_MINT;
      const id = await scheduleLocalTestAlert({ mint: targetMint, symbol });
      await refreshPushSetup();
      return id;
    },
    [refreshPushSetup]
  );

  const triggerRemoteTestAlert = useCallback(
    async (mint?: string) => {
      const targetMint = mint || SAMPLE_DEEP_LINK_MINT;
      return sendRemoteTestPush(apiBaseUrl, {
        walletPubkey: account?.address,
        mint: targetMint,
        pushToken: pushToken ?? undefined,
        sessionToken: activeSession?.sessionToken ?? null,
      });
    },
    [account?.address, activeSession?.sessionToken, apiBaseUrl, pushToken]
  );

  const isSessionVerified = Boolean(activeSession);

  const value = useMemo<ExitGuardContextValue>(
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
    <ExitGuardContext.Provider value={value}>{children}</ExitGuardContext.Provider>
  );
}
