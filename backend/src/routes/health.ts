import { Router } from 'express';
import type { ExitGuardsStore } from '../db';
import type { PushService } from '../services/push';
import type { SolanaService } from '../services/solana';

const HEALTH_SLOT_CACHE_MS = 10_000;

export function createHealthRouter(deps: {
  store: ExitGuardsStore;
  solana: SolanaService;
  push: PushService;
}) {
  const router = Router();
  let cachedSlot: number | null = null;
  let slotCachedAt = 0;
  let inFlightSlot: Promise<number | null> | null = null;

  router.get('/', async (_req, res) => {
    try {
      const polledPools = deps.store.getPolledPools().length;
      const pushStatus = deps.push.getStatus();

      const now = Date.now();
      if (now - slotCachedAt >= HEALTH_SLOT_CACHE_MS) {
        if (!inFlightSlot) {
          inFlightSlot = deps.solana
            .getLatestSlot()
            .then((slot) => {
              cachedSlot = slot;
              slotCachedAt = Date.now();
              return slot;
            })
            .catch(() => {
              cachedSlot = null;
              slotCachedAt = Date.now();
              return null;
            })
            .finally(() => {
              inFlightSlot = null;
            });
        }
        await inFlightSlot;
      }

      res.json({
        ok: true,
        service: 'exitguards-backend',
        timestamp: new Date().toISOString(),
        polledPools,
        fcmEnabled: pushStatus.fcmEnabled,
        fcmStatusReason: pushStatus.reason,
        solanaSlot: cachedSlot,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        service: 'exitguards-backend',
        error: err instanceof Error ? err.message : 'Health check failed',
      });
    }
  });

  return router;
}
