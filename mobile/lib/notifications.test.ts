import { beforeEach, describe, expect, it, vi } from 'vitest';

const callOrder: string[] = [];

const notifMocks = vi.hoisted(() => ({
  setNotificationChannelAsync: vi.fn(),
  getPermissionsAsync: vi.fn(),
  requestPermissionsAsync: vi.fn(),
  getDevicePushTokenAsync: vi.fn(),
  scheduleNotificationAsync: vi.fn(),
  setNotificationHandler: vi.fn(),
}));

vi.mock('expo-notifications', () => ({
  AndroidImportance: { MAX: 5 },
  setNotificationChannelAsync: notifMocks.setNotificationChannelAsync,
  getPermissionsAsync: notifMocks.getPermissionsAsync,
  requestPermissionsAsync: notifMocks.requestPermissionsAsync,
  getDevicePushTokenAsync: notifMocks.getDevicePushTokenAsync,
  scheduleNotificationAsync: notifMocks.scheduleNotificationAsync,
  setNotificationHandler: notifMocks.setNotificationHandler,
}));

import {
  EXITGUARD_ALERT_CHANNEL_ID,
  extractDeepLinkMintFromData,
  extractDeepLinkMintFromUrl,
  initializeNotificationsAndPushToken,
  scheduleLocalTestAlert,
} from '@/lib/notifications';

const VALID_MINT = '5xpFkGq6bQ7YdBu55UNcqv75XUH3KMA5FqqtMgSupump';

describe('Notifications & deep-link handling', () => {
  beforeEach(() => {
    callOrder.length = 0;
    vi.clearAllMocks();

    notifMocks.setNotificationChannelAsync.mockImplementation(async () => {
      callOrder.push('channel');
      return {};
    });
    notifMocks.getPermissionsAsync.mockImplementation(async () => {
      callOrder.push('getPermissions');
      return { status: 'undetermined' };
    });
    notifMocks.requestPermissionsAsync.mockImplementation(async () => {
      callOrder.push('requestPermissions');
      return { status: 'granted' };
    });
    notifMocks.getDevicePushTokenAsync.mockImplementation(async () => {
      callOrder.push('getToken');
      return { type: 'fcm', data: 'fcm-token-123' };
    });
    notifMocks.scheduleNotificationAsync.mockResolvedValue('notif-id-1');
  });

  it('creates Android notification channel BEFORE requesting permissions or push token', async () => {
    const res = await initializeNotificationsAndPushToken();
    expect(callOrder).toEqual(['channel', 'getPermissions', 'requestPermissions', 'getToken']);
    expect(notifMocks.setNotificationChannelAsync).toHaveBeenCalledWith(
      EXITGUARD_ALERT_CHANNEL_ID,
      expect.objectContaining({ importance: 5 })
    );
    expect(res.permission).toBe('granted');
    expect(res.pushToken).toBe('fcm-token-123');
  });

  it('handles denied permission gracefully without throwing or requesting push token', async () => {
    notifMocks.requestPermissionsAsync.mockResolvedValueOnce({ status: 'denied' });
    const res = await initializeNotificationsAndPushToken();
    expect(res.permission).toBe('denied');
    expect(res.pushToken).toBeNull();
    expect(notifMocks.getDevicePushTokenAsync).not.toHaveBeenCalled();
  });

  it('handles missing Google Play Services / FCM cleanly while keeping local alerts working', async () => {
    notifMocks.getDevicePushTokenAsync.mockRejectedValueOnce(
      new Error('SERVICE_NOT_AVAILABLE')
    );
    const res = await initializeNotificationsAndPushToken();
    expect(res.permission).toBe('granted');
    expect(res.pushToken).toBeNull();
    expect(res.statusMessage).toContain('Local alerts ready');

    const id = await scheduleLocalTestAlert({ mint: VALID_MINT, symbol: 'Blep' });
    expect(id).toBe('notif-id-1');
    expect(notifMocks.scheduleNotificationAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.objectContaining({
          data: {
            mint: VALID_MINT,
            url: `exitguard://holding/${VALID_MINT}`,
            isTestAlert: 'true',
          },
        }),
      })
    );
  });

  it('extracts valid mint from notification data payload and deep-link URL', () => {
    expect(
      extractDeepLinkMintFromData({
        mint: VALID_MINT,
        url: `exitguard://holding/${VALID_MINT}`,
      })
    ).toBe(VALID_MINT);

    expect(
      extractDeepLinkMintFromData({
        url: `exitguard://holding/${VALID_MINT}`,
      })
    ).toBe(VALID_MINT);

    expect(extractDeepLinkMintFromUrl(`exitguard://holding/${VALID_MINT}`)).toBe(
      VALID_MINT
    );
    expect(extractDeepLinkMintFromUrl('exitguard://holding/not-a-valid-mint')).toBeNull();
    expect(extractDeepLinkMintFromData({ mint: 'bad' })).toBeNull();
  });
});
