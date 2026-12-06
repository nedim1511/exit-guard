import Database from 'better-sqlite3';

export interface WatchedPoolRow {
  pool_address: string;
  mint: string;
  pool_name: string | null;
  baseline_reserve_usd: number;
  baseline_at: string;
  last_reserve_usd: number;
  last_checked_at: string;
  source: string;
}

export interface ReserveSnapshotRow {
  id: number;
  pool_address: string;
  reserve_usd: number;
  price_usd: number | null;
  captured_at: string;
}

export interface DeviceWatchRow {
  id: number;
  wallet_pubkey: string;
  push_token: string | null;
  mint: string;
  pool_address: string;
  threshold_pct: number;
  last_alerted_at: string | null;
  created_at: string;
}

export interface AuthNonceRow {
  nonce: string;
  wallet_pubkey: string;
  message: string;
  expires_at: string;
  used_at: string | null;
}

export interface DeviceSessionRow {
  session_token: string;
  wallet_pubkey: string;
  push_token: string | null;
  verified_at: string;
  last_seen_at: string;
}

export interface AlertEventRow {
  id: number;
  wallet_pubkey: string;
  mint: string;
  pool_address: string;
  drop_pct: number;
  baseline_reserve_usd: number;
  current_reserve_usd: number;
  push_status: string;
  created_at: string;
}

export function createDatabase(dbPath: string): Database.Database {
  const db = new Database(dbPath);
  if (dbPath !== ':memory:') {
    db.pragma('journal_mode = WAL');
  }
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS watched_pools (
      pool_address TEXT PRIMARY KEY,
      mint TEXT NOT NULL,
      pool_name TEXT,
      baseline_reserve_usd REAL NOT NULL,
      baseline_at TEXT NOT NULL,
      last_reserve_usd REAL NOT NULL,
      last_checked_at TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'user'
    );

    CREATE INDEX IF NOT EXISTS idx_watched_pools_mint
      ON watched_pools (mint);

    CREATE TABLE IF NOT EXISTS reserve_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pool_address TEXT NOT NULL,
      reserve_usd REAL NOT NULL,
      price_usd REAL,
      captured_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_reserve_snapshots_pool_time
      ON reserve_snapshots (pool_address, captured_at DESC);

    CREATE TABLE IF NOT EXISTS device_watches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wallet_pubkey TEXT NOT NULL,
      push_token TEXT,
      mint TEXT NOT NULL,
      pool_address TEXT NOT NULL,
      threshold_pct REAL NOT NULL DEFAULT 20,
      last_alerted_at TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(wallet_pubkey, mint)
    );

    CREATE INDEX IF NOT EXISTS idx_device_watches_pool
      ON device_watches (pool_address);

    CREATE TABLE IF NOT EXISTS auth_nonces (
      nonce TEXT PRIMARY KEY,
      wallet_pubkey TEXT NOT NULL,
      message TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT
    );

    CREATE TABLE IF NOT EXISTS device_sessions (
      session_token TEXT PRIMARY KEY,
      wallet_pubkey TEXT NOT NULL,
      push_token TEXT,
      verified_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_device_sessions_wallet
      ON device_sessions (wallet_pubkey);

    CREATE TABLE IF NOT EXISTS alert_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wallet_pubkey TEXT NOT NULL,
      mint TEXT NOT NULL,
      pool_address TEXT NOT NULL,
      drop_pct REAL NOT NULL,
      baseline_reserve_usd REAL NOT NULL,
      current_reserve_usd REAL NOT NULL,
      push_status TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  return db;
}

export class ExitGuardStore {
  constructor(public readonly db: Database.Database) {}

  upsertWatchedPool(params: {
    poolAddress: string;
    mint: string;
    poolName: string | null;
    reserveUsd: number;
    nowIso: string;
    source: 'user' | 'demo' | 'scan';
  }): { pool: WatchedPoolRow; resetBaseline: boolean } {
    const existingByPool = this.db
      .prepare('SELECT * FROM watched_pools WHERE pool_address = ?')
      .get(params.poolAddress) as WatchedPoolRow | undefined;

    // If this mint previously pinned a different pool, replace it & reset baseline per spec.
    const existingByMint = this.db
      .prepare('SELECT * FROM watched_pools WHERE mint = ? AND pool_address != ?')
      .all(params.mint, params.poolAddress) as WatchedPoolRow[];

    let resetBaseline = false;
    if (existingByMint.length > 0 && !existingByPool) {
      resetBaseline = true;
      this.db
        .prepare('DELETE FROM watched_pools WHERE mint = ? AND pool_address != ?')
        .run(params.mint, params.poolAddress);
      this.db
        .prepare(
          'UPDATE device_watches SET pool_address = ?, last_alerted_at = NULL WHERE mint = ?'
        )
        .run(params.poolAddress, params.mint);
    }

    if (existingByPool) {
      const nextSource =
        existingByPool.source === 'user' || params.source === 'user'
          ? 'user'
          : params.source === 'demo' || existingByPool.source === 'demo'
            ? 'demo'
            : 'scan';
      this.db
        .prepare(
          `UPDATE watched_pools
           SET pool_name = COALESCE(?, pool_name),
               last_reserve_usd = ?,
               last_checked_at = ?,
               source = ?
           WHERE pool_address = ?`
        )
        .run(
          params.poolName,
          params.reserveUsd,
          params.nowIso,
          nextSource,
          params.poolAddress
        );
    } else {
      this.db
        .prepare(
          `INSERT INTO watched_pools (
            pool_address, mint, pool_name, baseline_reserve_usd, baseline_at,
            last_reserve_usd, last_checked_at, source
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          params.poolAddress,
          params.mint,
          params.poolName,
          params.reserveUsd,
          params.nowIso,
          params.reserveUsd,
          params.nowIso,
          params.source
        );
    }

    const pool = this.db
      .prepare('SELECT * FROM watched_pools WHERE pool_address = ?')
      .get(params.poolAddress) as WatchedPoolRow;
    return { pool, resetBaseline };
  }

  recordSnapshot(params: {
    poolAddress: string;
    reserveUsd: number;
    priceUsd: number | null;
    capturedAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO reserve_snapshots (pool_address, reserve_usd, price_usd, captured_at)
         VALUES (?, ?, ?, ?)`
      )
      .run(params.poolAddress, params.reserveUsd, params.priceUsd, params.capturedAt);
  }

  getSnapshots(poolAddress: string, limit = 48): ReserveSnapshotRow[] {
    return this.db
      .prepare(
        `SELECT * FROM reserve_snapshots
         WHERE pool_address = ?
         ORDER BY captured_at DESC, id DESC
         LIMIT ?`
      )
      .all(poolAddress, limit) as ReserveSnapshotRow[];
  }

  getWatchedPoolByMint(mint: string): WatchedPoolRow | undefined {
    return this.db
      .prepare('SELECT * FROM watched_pools WHERE mint = ? LIMIT 1')
      .get(mint) as WatchedPoolRow | undefined;
  }

  getPolledPools(): WatchedPoolRow[] {
    return this.db
      .prepare(
        `SELECT DISTINCT wp.*
         FROM watched_pools wp
         LEFT JOIN device_watches dw ON dw.pool_address = wp.pool_address
         WHERE wp.source = 'demo' OR dw.id IS NOT NULL`
      )
      .all() as WatchedPoolRow[];
  }

  upsertDeviceWatch(params: {
    walletPubkey: string;
    pushToken: string | null;
    mint: string;
    poolAddress: string;
    thresholdPct: number;
    nowIso: string;
  }): DeviceWatchRow {
    this.db
      .prepare(
        `INSERT INTO device_watches (
          wallet_pubkey, push_token, mint, pool_address, threshold_pct, created_at
        ) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(wallet_pubkey, mint) DO UPDATE SET
          push_token = COALESCE(excluded.push_token, device_watches.push_token),
          pool_address = excluded.pool_address,
          threshold_pct = excluded.threshold_pct`
      )
      .run(
        params.walletPubkey,
        params.pushToken,
        params.mint,
        params.poolAddress,
        params.thresholdPct,
        params.nowIso
      );

    return this.db
      .prepare(
        'SELECT * FROM device_watches WHERE wallet_pubkey = ? AND mint = ?'
      )
      .get(params.walletPubkey, params.mint) as DeviceWatchRow;
  }

  deleteDeviceWatch(walletPubkey: string, mint: string): number {
    const info = this.db
      .prepare('DELETE FROM device_watches WHERE wallet_pubkey = ? AND mint = ?')
      .run(walletPubkey, mint);
    return info.changes;
  }

  getWatchesForWallet(walletPubkey: string): DeviceWatchRow[] {
    return this.db
      .prepare('SELECT * FROM device_watches WHERE wallet_pubkey = ? ORDER BY created_at DESC')
      .all(walletPubkey) as DeviceWatchRow[];
  }

  getWatchesForPool(poolAddress: string): DeviceWatchRow[] {
    return this.db
      .prepare('SELECT * FROM device_watches WHERE pool_address = ?')
      .all(poolAddress) as DeviceWatchRow[];
  }

  markWatchAlerted(watchId: number, alertedAt: string): void {
    this.db
      .prepare('UPDATE device_watches SET last_alerted_at = ? WHERE id = ?')
      .run(alertedAt, watchId);
  }

  recordAlertEvent(params: {
    walletPubkey: string;
    mint: string;
    poolAddress: string;
    dropPct: number;
    baselineReserveUsd: number;
    currentReserveUsd: number;
    pushStatus: string;
    createdAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO alert_events (
          wallet_pubkey, mint, pool_address, drop_pct, baseline_reserve_usd,
          current_reserve_usd, push_status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        params.walletPubkey,
        params.mint,
        params.poolAddress,
        params.dropPct,
        params.baselineReserveUsd,
        params.currentReserveUsd,
        params.pushStatus,
        params.createdAt
      );
  }

  createAuthNonce(params: {
    nonce: string;
    walletPubkey: string;
    message: string;
    expiresAt: string;
  }): void {
    this.db
      .prepare('DELETE FROM auth_nonces WHERE expires_at < ?')
      .run(new Date().toISOString());
    this.db
      .prepare(
        `INSERT INTO auth_nonces (nonce, wallet_pubkey, message, expires_at)
         VALUES (?, ?, ?, ?)`
      )
      .run(params.nonce, params.walletPubkey, params.message, params.expiresAt);
  }

  getAuthNonce(nonce: string): AuthNonceRow | undefined {
    return this.db
      .prepare('SELECT * FROM auth_nonces WHERE nonce = ?')
      .get(nonce) as AuthNonceRow | undefined;
  }

  consumeAuthNonce(nonce: string, usedAt: string): void {
    this.db
      .prepare('UPDATE auth_nonces SET used_at = ? WHERE nonce = ?')
      .run(usedAt, nonce);
  }

  createDeviceSession(params: {
    sessionToken: string;
    walletPubkey: string;
    pushToken: string | null;
    nowIso: string;
  }): DeviceSessionRow {
    this.db
      .prepare(
        `INSERT INTO device_sessions (
          session_token, wallet_pubkey, push_token, verified_at, last_seen_at
        ) VALUES (?, ?, ?, ?, ?)`
      )
      .run(
        params.sessionToken,
        params.walletPubkey,
        params.pushToken,
        params.nowIso,
        params.nowIso
      );

    if (params.pushToken) {
      this.db
        .prepare(
          'UPDATE device_watches SET push_token = ? WHERE wallet_pubkey = ?'
        )
        .run(params.pushToken, params.walletPubkey);
    }

    return this.db
      .prepare('SELECT * FROM device_sessions WHERE session_token = ?')
      .get(params.sessionToken) as DeviceSessionRow;
  }

  getDeviceSession(sessionToken: string): DeviceSessionRow | undefined {
    return this.db
      .prepare('SELECT * FROM device_sessions WHERE session_token = ?')
      .get(sessionToken) as DeviceSessionRow | undefined;
  }

  getLatestSessionForWallet(walletPubkey: string): DeviceSessionRow | undefined {
    return this.db
      .prepare(
        `SELECT * FROM device_sessions
         WHERE wallet_pubkey = ?
         ORDER BY verified_at DESC
         LIMIT 1`
      )
      .get(walletPubkey) as DeviceSessionRow | undefined;
  }

  updateSessionPushToken(sessionToken: string, pushToken: string, nowIso: string): void {
    this.db
      .prepare(
        'UPDATE device_sessions SET push_token = ?, last_seen_at = ? WHERE session_token = ?'
      )
      .run(pushToken, nowIso, sessionToken);
  }
}
