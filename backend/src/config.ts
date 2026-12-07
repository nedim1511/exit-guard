import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

export type OutputMintSymbol = 'USDC' | 'SOL' | 'SKR';

export interface OutputTokenSpec {
  symbol: OutputMintSymbol;
  mint: string;
  decimals: number;
  name: string;
}

export const SOL_MINT = 'So11111111111111111111111111111111111111112';

export const OUTPUT_TOKENS: Record<OutputMintSymbol, OutputTokenSpec> = {
  USDC: {
    symbol: 'USDC',
    mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    decimals: 6,
    name: 'USD Coin',
  },
  SOL: {
    symbol: 'SOL',
    mint: SOL_MINT,
    decimals: 9,
    name: 'Solana',
  },
  SKR: {
    symbol: 'SKR',
    mint: 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3',
    decimals: 6,
    name: 'Seeker',
  },
};

export function resolveOutputToken(input?: string): OutputTokenSpec {
  const key = (input ?? 'USDC').toUpperCase();
  if (key === 'SOL') return OUTPUT_TOKENS.SOL;
  if (key === 'SKR') return OUTPUT_TOKENS.SKR;
  return OUTPUT_TOKENS.USDC;
}

/**
 * Curated read-only mainnet wallet fallback when DEMO_WALLET_PUBKEY is unset.
 * Holds multiple SPL tokens so empty-wallet judges immediately see real exit gaps.
 */
export const DEFAULT_DEMO_WALLET_PUBKEY =
  '95ddWCEqs7bX1vAPFXgAxNKmYkCvpQFiurCk4KWg2AST';

export interface AppConfig {
  host: string;
  port: number;
  apiBaseUrl: string;
  solanaRpcUrl: string;
  coingeckoApiKey: string;
  coingeckoBaseUrl: string;
  jupiterApiKey: string;
  jupiterBaseUrl: string;
  firebaseServiceAccountPath: string;
  demoWalletPubkey: string;
  sqlitePath: string;
  topHoldingsLimit: number;
  quoteTtlMs: number;
  pollIntervalMs: number;
  watchThresholdPct: number;
  alertCooldownMs: number;
  enablePoller: boolean;
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    host: process.env.HOST || '0.0.0.0',
    port: Number(process.env.PORT || 3101),
    apiBaseUrl: process.env.API_BASE_URL || 'http://localhost:3101',
    solanaRpcUrl: process.env.SOLANA_RPC_URL || '',
    coingeckoApiKey: process.env.COINGECKO_API_KEY || '',
    coingeckoBaseUrl:
      process.env.COINGECKO_BASE_URL || 'https://pro-api.coingecko.com/api/v3',
    jupiterApiKey: process.env.JUPITER_API_KEY || '',
    jupiterBaseUrl:
      process.env.JUPITER_BASE_URL || 'https://api.jup.ag/swap/v1',
    firebaseServiceAccountPath: process.env.FIREBASE_SERVICE_ACCOUNT_PATH || '',
    demoWalletPubkey:
      process.env.DEMO_WALLET_PUBKEY?.trim() || DEFAULT_DEMO_WALLET_PUBKEY,
    sqlitePath:
      process.env.SQLITE_PATH || path.resolve(process.cwd(), 'exitguards.db'),
    topHoldingsLimit: 18,
    quoteTtlMs: 45_000,
    pollIntervalMs: Number(process.env.POLL_INTERVAL_MS || 60_000),
    watchThresholdPct: 20,
    alertCooldownMs: 6 * 60 * 60 * 1000,
    enablePoller: process.env.DISABLE_POLLER !== 'true',
    ...overrides,
  };
}

export const config = loadConfig();
