import { Router } from 'express';
import type { PushService } from '../services/push';
import type { SolanaService } from '../services/solana';
import type { ExitGuardStore } from '../db';

export function createHealthRouter(deps: {
  store: ExitGuardStore;
  solana: SolanaService;
  push: PushService;
}) {
  const router = Router();

  router.get('/', async (_req, res) => {
    const polledPools = deps.store.getPolledPools().length;
    const pushStatus = deps.push.getStatus();

    let solanaSlot: number | null = null;
    try {
      solanaSlot = await deps.solana.getLatestSlot();
    } catch {
      solanaSlot = null;
    }

    res.json({
      ok: true,
      service: 'exitguard-backend',
      timestamp: new Date().toISOString(),
      polledPools,
      fcmEnabled: pushStatus.fcmEnabled,
      fcmStatusReason: pushStatus.reason,
      solanaSlot,
    });
  });

  return router;
}
