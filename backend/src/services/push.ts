import fs from 'node:fs';
import path from 'node:path';
import admin from 'firebase-admin';

export interface PushPayload {
  pushToken: string;
  title: string;
  body: string;
  data: Record<string, string>;
}

export interface PushSendResult {
  sent: boolean;
  provider: 'fcm' | 'expo' | 'unconfigured';
  messageId?: string;
  reason?: string;
}

export class PushService {
  private fcmApp: admin.app.App | null = null;
  private initError: string | null = null;

  constructor(
    private readonly firebaseServiceAccountPath: string,
    private readonly fetchImpl: typeof fetch = fetch
  ) {
    this.tryInitFirebase();
  }

  private tryInitFirebase(): void {
    if (!this.firebaseServiceAccountPath) {
      this.initError = 'FIREBASE_SERVICE_ACCOUNT_PATH is not set';
      return;
    }

    const resolved = path.resolve(process.cwd(), this.firebaseServiceAccountPath);
    if (!fs.existsSync(resolved)) {
      this.initError = `Service account file not found at ${this.firebaseServiceAccountPath}`;
      return;
    }

    try {
      const raw = fs.readFileSync(resolved, 'utf8');
      const serviceAccount = JSON.parse(raw) as admin.ServiceAccount;
      const existing = admin.apps.find((app) => app?.name === 'exitguards-fcm');
      this.fcmApp =
        existing ??
        admin.initializeApp(
          {
            credential: admin.credential.cert(serviceAccount),
          },
          'exitguards-fcm'
        );
      this.initError = null;
    } catch (err) {
      this.initError =
        err instanceof Error ? err.message : 'Failed to initialize Firebase Admin SDK';
    }
  }

  isFcmEnabled(): boolean {
    return this.fcmApp !== null;
  }

  getStatus(): { fcmEnabled: boolean; reason: string | null } {
    return {
      fcmEnabled: this.fcmApp !== null,
      reason: this.initError,
    };
  }

  async sendAlert(payload: PushPayload): Promise<PushSendResult> {
    if (!payload.pushToken) {
      return {
        sent: false,
        provider: 'unconfigured',
        reason: 'No push token provided',
      };
    }

    if (payload.pushToken.startsWith('ExponentPushToken[')) {
      return this.sendExpoPush(payload);
    }

    if (!this.fcmApp) {
      return {
        sent: false,
        provider: 'unconfigured',
        reason: this.initError || 'Firebase Admin SDK is not initialized',
      };
    }

    try {
      const messageId = await this.fcmApp.messaging().send({
        token: payload.pushToken,
        notification: {
          title: payload.title,
          body: payload.body,
        },
        data: payload.data,
        android: {
          priority: 'high',
          notification: {
            channelId: 'exitguards-alerts',
            sound: 'default',
          },
        },
      });
      return {
        sent: true,
        provider: 'fcm',
        messageId,
      };
    } catch (err) {
      return {
        sent: false,
        provider: 'fcm',
        reason: err instanceof Error ? err.message : 'FCM send error',
      };
    }
  }

  private async sendExpoPush(payload: PushPayload): Promise<PushSendResult> {
    try {
      const res = await this.fetchImpl('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          to: payload.pushToken,
          title: payload.title,
          body: payload.body,
          data: payload.data,
          channelId: 'exitguards-alerts',
          priority: 'high',
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        data?: { id?: string; status?: string; message?: string };
      };
      if (!res.ok || json.data?.status === 'error') {
        return {
          sent: false,
          provider: 'expo',
          reason: json.data?.message || `Expo push HTTP ${res.status}`,
        };
      }
      return {
        sent: true,
        provider: 'expo',
        messageId: json.data?.id,
      };
    } catch (err) {
      return {
        sent: false,
        provider: 'expo',
        reason: err instanceof Error ? err.message : 'Expo push network error',
      };
    }
  }
}
