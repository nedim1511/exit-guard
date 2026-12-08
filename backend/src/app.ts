import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import { loadConfig, type AppConfig } from './config';
import { createDatabase, ExitGuardsStore } from './db';
import { createAuthRouter } from './routes/auth';
import { createHealthRouter } from './routes/health';
import { createScanRouter } from './routes/scan';
import { createSwapRouter } from './routes/swap';
import { createWatchRouter } from './routes/watch';
import { CoinGeckoService } from './services/coingecko';
import { JupiterService } from './services/jupiter';
import { ReservePollerService } from './services/poller';
import { PushService } from './services/push';
import { ScannerService } from './services/scanner';
import { SolanaService } from './services/solana';
import { createIpRateLimiter } from './utils/rateLimit';

export interface AppContext {
  app: express.Express;
  config: AppConfig;
  store: ExitGuardsStore;
  poller: ReservePollerService;
  coingecko: CoinGeckoService;
  jupiter: JupiterService;
  solana: SolanaService;
  push: PushService;
  scanner: ScannerService;
}

export function createApp(overrides: {
  config?: Partial<AppConfig>;
  solana?: SolanaService;
  coingecko?: CoinGeckoService;
  jupiter?: JupiterService;
  push?: PushService;
} = {}): AppContext {
  const config = loadConfig(overrides.config);
  const db = createDatabase(config.sqlitePath);
  const store = new ExitGuardsStore(db);

  const solana = overrides.solana ?? new SolanaService(config.solanaRpcUrl);
  const coingecko =
    overrides.coingecko ??
    new CoinGeckoService(config.coingeckoBaseUrl, config.coingeckoApiKey);
  const jupiter =
    overrides.jupiter ??
    new JupiterService(config.jupiterBaseUrl, config.jupiterApiKey);
  const push =
    overrides.push ?? new PushService(config.firebaseServiceAccountPath);

  const scanner = new ScannerService(config, store, solana, coingecko, jupiter);
  const poller = new ReservePollerService(config, store, coingecko, push, scanner);

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(cors());
  app.use(express.json({ limit: '512kb' }));

  const globalApiLimiter = createIpRateLimiter({ windowMs: 60_000, maxRequests: 120 });
  const scanRateLimiter = createIpRateLimiter({ windowMs: 60_000, maxRequests: 20 });
  const holdingRateLimiter = createIpRateLimiter({ windowMs: 60_000, maxRequests: 30 });
  const authRateLimiter = createIpRateLimiter({ windowMs: 60_000, maxRequests: 20 });
  const swapBuildRateLimiter = createIpRateLimiter({ windowMs: 60_000, maxRequests: 20 });
  const swapVerifyRateLimiter = createIpRateLimiter({ windowMs: 60_000, maxRequests: 60 });
  const pushTestRateLimiter = createIpRateLimiter({ windowMs: 60_000, maxRequests: 8 });

  app.use('/health', createHealthRouter({ store, solana, push }));

  // Cover EVERY /api route with baseline IP rate limiting, plus tighter route limits
  app.use('/api', globalApiLimiter);
  app.use('/api/auth', authRateLimiter, createAuthRouter(store));
  app.use('/api/wallet', scanRateLimiter);
  app.use('/api/demo', scanRateLimiter);
  app.use('/api/holding', holdingRateLimiter);
  app.use('/api', createScanRouter({ config, scanner, store }));
  app.use('/api/swap/build', swapBuildRateLimiter);
  app.use('/api/swap/verify', swapVerifyRateLimiter);
  app.use('/api/swap', createSwapRouter({ config, store, solana, jupiter }));
  app.use('/api/push/test', pushTestRateLimiter);
  app.use('/api', createWatchRouter({ config, store, scanner, push }));

  // Serve the static landing page (and MWA favicon.ico) when present alongside backend/
  const landingDir = path.resolve(__dirname, '../../landing');
  if (fs.existsSync(landingDir)) {
    // Do not publicly expose repo markdown docs from the landing directory
    app.use((req, res, next) => {
      if (req.path.toLowerCase().endsWith('.md')) {
        res.status(404).end();
        return;
      }
      next();
    });
    app.use(
      express.static(landingDir, {
        index: 'index.html',
        dotfiles: 'ignore',
        maxAge: '1h',
      })
    );
  }

  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      console.error('[api] unhandled error:', err instanceof Error ? err.message : err);
      if (res.headersSent) return;
      res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
    }
  );

  return {
    app,
    config,
    store,
    poller,
    coingecko,
    jupiter,
    solana,
    push,
    scanner,
  };
}
