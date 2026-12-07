import { render, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Linking } from 'react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const routerPush = vi.fn();
vi.mock('expo-router', () => ({
  Stack: Object.assign(({ children }: { children?: React.ReactNode }) => children, {
    Screen: () => null,
  }),
  useRouter: () => ({ push: routerPush }),
  useRootNavigationState: () => ({ key: 'root-ready' }),
}));

const notifMocks = vi.hoisted(() => ({
  getLastNotificationResponseAsync: vi.fn(),
  clearLastNotificationResponseAsync: vi.fn().mockResolvedValue(undefined),
  addNotificationResponseReceivedListener: vi.fn(() => ({ remove: vi.fn() })),
  setNotificationHandler: vi.fn(),
}));

vi.mock('expo-notifications', () => ({
  getLastNotificationResponseAsync: notifMocks.getLastNotificationResponseAsync,
  clearLastNotificationResponseAsync: notifMocks.clearLastNotificationResponseAsync,
  addNotificationResponseReceivedListener:
    notifMocks.addNotificationResponseReceivedListener,
  setNotificationHandler: notifMocks.setNotificationHandler,
}));

const exitGuardsState = vi.hoisted(() => ({
  isHydrating: false,
  onboardingCompleted: true,
}));

vi.mock('@/components/exitguards-provider', () => ({
  useExitGuards: () => exitGuardsState,
}));

vi.mock('expo-status-bar', () => ({ StatusBar: () => null }));
vi.mock('react-native-reanimated', () => ({}));
vi.mock('@/components/app-providers', () => ({
  AppProviders: ({ children }: { children?: React.ReactNode }) => children,
}));

import { NotificationDeepLinkListener } from '@/app/_layout';

const VALID_MINT = '5xpFkGq6bQ7YdBu55UNcqv75XUH3KMA5FqqtMgSupump';
const DEMO_WALLET = '95ddWCEqs7bX1vAPFXgAxNKmYkCvpQFiurCk4KWg2AST';

describe('NotificationDeepLinkListener', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    exitGuardsState.isHydrating = false;
    exitGuardsState.onboardingCompleted = true;
  });

  it('routes cold-start notification taps to holding detail with demo wallet context', async () => {
    vi.spyOn(Linking, 'getInitialURL').mockResolvedValueOnce(null);
    notifMocks.getLastNotificationResponseAsync.mockResolvedValueOnce({
      notification: {
        request: {
          identifier: 'notif-cold-1',
          content: {
            data: {
              mint: VALID_MINT,
              isDemo: '1',
              wallet: DEMO_WALLET,
            },
          },
        },
      },
    });

    await render(<NotificationDeepLinkListener />);

    await waitFor(() => {
      expect(routerPush).toHaveBeenCalledWith({
        pathname: '/holding/[mint]',
        params: {
          mint: VALID_MINT,
          isDemo: '1',
          wallet: DEMO_WALLET,
        },
      });
    });
  });

  it('gives an explicit deep-link URI precedence over an older cached notification response', async () => {
    vi.spyOn(Linking, 'getInitialURL').mockResolvedValueOnce(
      `exitguards://holding/${VALID_MINT}`
    );
    notifMocks.getLastNotificationResponseAsync.mockResolvedValueOnce({
      notification: {
        request: {
          identifier: 'notif-old-1',
          content: {
            data: { mint: VALID_MINT },
          },
        },
      },
    });

    await render(<NotificationDeepLinkListener />);

    await waitFor(() => {
      expect(Linking.getInitialURL).toHaveBeenCalledOnce();
    });
    expect(notifMocks.getLastNotificationResponseAsync).not.toHaveBeenCalled();
    expect(routerPush).not.toHaveBeenCalled();
  });

  it('routes remote FCM notification tap using exitguards:// URL payload', async () => {
    vi.spyOn(Linking, 'getInitialURL').mockResolvedValueOnce(null);
    notifMocks.getLastNotificationResponseAsync.mockResolvedValueOnce({
      notification: {
        request: {
          identifier: 'fcm-alert-1',
          content: {
            data: {
              url: `exitguards://holding/${VALID_MINT}`,
            },
          },
        },
      },
    });

    await render(<NotificationDeepLinkListener />);

    await waitFor(() => {
      expect(routerPush).toHaveBeenCalledWith({
        pathname: '/holding/[mint]',
        params: {
          mint: VALID_MINT,
        },
      });
    });
    expect(notifMocks.clearLastNotificationResponseAsync).toHaveBeenCalledOnce();
  });

  it('defers notification deep-link routing until onboarding has completed', async () => {
    exitGuardsState.onboardingCompleted = false;
    vi.spyOn(Linking, 'getInitialURL').mockResolvedValueOnce(null);
    notifMocks.getLastNotificationResponseAsync.mockResolvedValueOnce({
      notification: {
        request: {
          identifier: 'notif-pre-onboard-1',
          content: {
            data: { mint: VALID_MINT },
          },
        },
      },
    });

    const view = await render(<NotificationDeepLinkListener />);
    await waitFor(() => {
      expect(notifMocks.getLastNotificationResponseAsync).toHaveBeenCalledOnce();
    });
    expect(routerPush).not.toHaveBeenCalled();

    exitGuardsState.onboardingCompleted = true;
    await view.rerender(<NotificationDeepLinkListener />);
    await waitFor(() => {
      expect(routerPush).toHaveBeenCalledWith({
        pathname: '/holding/[mint]',
        params: { mint: VALID_MINT },
      });
    });
  });
});
