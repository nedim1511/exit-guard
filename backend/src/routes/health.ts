import { Router } from 'express';
import type { ExitGuardStore } from '../db';
import type { PushService } from '../services/push';
import type { SolanaService } from '../services/solana';

const HEALTH_SLOT_CACHE_MS = 10_000;

export function createHealthRouter(deps: {
  store: ExitGuardStore;
  solana: SolanaService;
  push: PushService;
}) {
  const router = Router();
  let cachedSlot: number | null = null;
  let slotCachedAt = 0;

  router.get('/', async (_req, res) => {
    const polledPools = deps.store.getPolledPools().length;
    const pushStatus = deps.push.getStatus();

    const now = Date.now();
    if (now - slotCachedAt >= HEALTH_SLOT_CACHE_MS) {
      try {
        cachedSlot = await deps.solana.getLatestSlot();
      } catch {
        cachedSlot = null;
      }
      slotCachedAt = now;
    }

    res.json({
      ok: true,
      service: 'exitguard-backend',
      timestamp: new Date().toISOString(),
      polledPools,
      fcmEnabled: pushStatus.fcmEnabled,
      fcmStatusReason: pushStatus.reason,
      solanaSlot: cachedSlot,
    });
  });

  return router;
}
