import Database from 'better-sqlite3';

export interface WatchedPoolRow {
  pool_address: string;
  pool_name: string | null;
  baseline_reserve_usd: number;
  baseline_at: string;
  last_reserve_usd: number;
  last_checked_at: string;
  source: string;
}

export interface MintPoolPinRow {
  mint: string;
  pool_address: string;
  pinned_at: string;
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
  baseline_reserve_usd: number;
  baseline_at: string;
  alert_active: number;
  last_alerted_at: string | null;
  last_attempt_at: string | null;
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
  expires_at: string;
  last_seen_at: string;
}

export interface SwapIntentRow {
  tx_message_hash: string;
  wallet_pubkey: string;
  input_mint: string;
  output_mint: string;
  in_amount_raw: string;
  min_out_raw: string;
  last_valid_block_height: number | null;
  created_at: string;
}

export interface WatchAlertDeliveryRow {
  watch_id: number;
  pool_address: string;
  baseline_at: string;
  push_token: string;
  status: 'delivered' | 'failed';
  last_attempt_at: string;
}

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function ensureColumn(
  db: Database.Database,
  table: string,
  column: string,
  definition: string
): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{
    name: string;
  }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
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
      pool_name TEXT,
      baseline_reserve_usd REAL NOT NULL,
      baseline_at TEXT NOT NULL,
      last_reserve_usd REAL NOT NULL,
      last_checked_at TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'scan'
    );

    CREATE TABLE IF NOT EXISTS mint_pool_pins (
      mint TEXT PRIMARY KEY,
      pool_address TEXT NOT NULL,
      pinned_at TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'scan'
    );

    CREATE INDEX IF NOT EXISTS idx_mint_pool_pins_pool
      ON mint_pool_pins (pool_address);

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
      baseline_reserve_usd REAL NOT NULL DEFAULT 0,
      baseline_at TEXT NOT NULL DEFAULT '',
      alert_active INTEGER NOT NULL DEFAULT 0,
      last_alerted_at TEXT,
      last_attempt_at TEXT,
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
      expires_at TEXT NOT NULL DEFAULT '',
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

    CREATE TABLE IF NOT EXISTS swap_intents (
      tx_message_hash TEXT PRIMARY KEY,
      wallet_pubkey TEXT NOT NULL,
      input_mint TEXT NOT NULL,
      output_mint TEXT NOT NULL,
      in_amount_raw TEXT NOT NULL,
      min_out_raw TEXT NOT NULL,
      last_valid_block_height INTEGER,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS watch_alert_deliveries (
      watch_id INTEGER NOT NULL,
      pool_address TEXT NOT NULL,
      baseline_at TEXT NOT NULL,
      push_token TEXT NOT NULL,
      status TEXT NOT NULL,
      last_attempt_at TEXT NOT NULL,
      PRIMARY KEY (watch_id, pool_address, baseline_at, push_token)
    );
  `);

  // Non-destructive migrations for existing local SQLite files from Day 1
  ensureColumn(db, 'device_watches', 'baseline_reserve_usd', 'REAL NOT NULL DEFAULT 0');
  ensureColumn(db, 'device_watches', 'baseline_at', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'device_watches', 'alert_active', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'device_watches', 'last_attempt_at', 'TEXT');
  ensureColumn(db, 'device_sessions', 'expires_at', "TEXT NOT NULL DEFAULT ''");

  // Backfill legacy sessions that predated expires_at so they cannot live indefinitely
  const legacySessions = db
    .prepare("SELECT session_token, verified_at FROM device_sessions WHERE expires_at = ''")
    .all() as Array<{ session_token: string; verified_at: string }>;
  for (const row of legacySessions) {
    const verifiedMs = Date.parse(row.verified_at);
    if (!Number.isFinite(verifiedMs)) {
      db.prepare('DELETE FROM device_sessions WHERE session_token = ?').run(row.session_token);
    } else {
      const backfilledExpiry = new Date(verifiedMs + SESSION_TTL_MS).toISOString();
      db.prepare('UPDATE device_sessions SET expires_at = ? WHERE session_token = ?').run(
        backfilledExpiry,
        row.session_token
      );
    }
  }

  return db;
}

export class ExitGuardsStore {
  constructor(public readonly db: Database.Database) {}

  /**
   * Discovery path only: pins a mint -> pool_address and initializes/updates the pool row
   * atomically in a single transaction. Never called by the background reserve poller.
   */
  pinMintPool(params: {
    poolAddress: string;
    mint: string;
    poolName: string | null;
    reserveUsd: number;
    nowIso: string;
    source: 'user' | 'demo' | 'scan';
  }): { pool: WatchedPoolRow; resetBaseline: boolean } {
    const tx = this.db.transaction(() => {
      const existingPin = this.db
        .prepare('SELECT * FROM mint_pool_pins WHERE mint = ?')
        .get(params.mint) as MintPoolPinRow | undefined;

      const resetBaseline = Boolean(
        existingPin && existingPin.pool_address !== params.poolAddress
      );

      const existingPool = this.db
        .prepare('SELECT * FROM watched_pools WHERE pool_address = ?')
        .get(params.poolAddress) as WatchedPoolRow | undefined;

      const nextSource =
        existingPool?.source === 'demo' || params.source === 'demo'
          ? 'demo'
          : existingPool?.source === 'user' || params.source === 'user'
            ? 'user'
            : 'scan';

      if (existingPool) {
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
              pool_address, pool_name, baseline_reserve_usd, baseline_at,
              last_reserve_usd, last_checked_at, source
            ) VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            params.poolAddress,
            params.poolName,
            params.reserveUsd,
            params.nowIso,
            params.reserveUsd,
            params.nowIso,
            nextSource
          );
      }

      const pinSource =
        existingPin?.source === 'demo' || params.source === 'demo'
          ? 'demo'
          : params.source;

      this.db
        .prepare(
          `INSERT INTO mint_pool_pins (mint, pool_address, pinned_at, source)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(mint) DO UPDATE SET
             pool_address = excluded.pool_address,
             pinned_at = CASE WHEN mint_pool_pins.pool_address != excluded.pool_address THEN excluded.pinned_at ELSE mint_pool_pins.pinned_at END,
             source = excluded.source`
        )
        .run(params.mint, params.poolAddress, params.nowIso, pinSource);

      if (resetBaseline) {
        this.db
          .prepare(
            `DELETE FROM watch_alert_deliveries
             WHERE watch_id IN (SELECT id FROM device_watches WHERE mint = ?)`
          )
          .run(params.mint);
        this.db
          .prepare(
            `UPDATE device_watches
             SET pool_address = ?,
                 baseline_reserve_usd = ?,
                 baseline_at = ?,
                 alert_active = 0,
                 last_alerted_at = NULL,
                 last_attempt_at = NULL
             WHERE mint = ?`
          )
          .run(params.poolAddress, params.reserveUsd, params.nowIso, params.mint);
      }

      const pool = this.db
        .prepare('SELECT * FROM watched_pools WHERE pool_address = ?')
        .get(params.poolAddress) as WatchedPoolRow;
      return { pool, resetBaseline };
    });

    return tx();
  }

  /**
   * Poller-only update: updates observed reserve on an existing pool row without
   * ever modifying mint_pool_pins or device_watches targets.
   */
  updatePolledPoolReserve(params: {
    poolAddress: string;
    poolName: string | null;
    reserveUsd: number;
    nowIso: string;
  }): boolean {
    const info = this.db
      .prepare(
        `UPDATE watched_pools
         SET pool_name = COALESCE(?, pool_name),
             last_reserve_usd = ?,
             last_checked_at = ?
         WHERE pool_address = ?`
      )
      .run(params.poolName, params.reserveUsd, params.nowIso, params.poolAddress);
    return info.changes > 0;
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

  getPinnedPoolByMint(mint: string): (WatchedPoolRow & { mint: string }) | undefined {
    const row = this.db
      .prepare(
        `SELECT wp.*, mp.mint
         FROM mint_pool_pins mp
         JOIN watched_pools wp ON wp.pool_address = mp.pool_address
         WHERE mp.mint = ?
         LIMIT 1`
      )
      .get(mint) as (WatchedPoolRow & { mint: string }) | undefined;
    return row;
  }

  getPolledPools(): Array<WatchedPoolRow & { sample_mint: string | null }> {
    return this.db
      .prepare(
        `SELECT DISTINCT wp.*,
                (SELECT mp.mint FROM mint_pool_pins mp WHERE mp.pool_address = wp.pool_address LIMIT 1) AS sample_mint
         FROM watched_pools wp
         LEFT JOIN device_watches dw ON dw.pool_address = wp.pool_address
         WHERE wp.source = 'demo' OR dw.id IS NOT NULL`
      )
      .all() as Array<WatchedPoolRow & { sample_mint: string | null }>;
  }

  countWatchesForWallet(walletPubkey: string): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS count FROM device_watches WHERE wallet_pubkey = ?')
      .get(walletPubkey) as { count: number };
    return row.count;
  }

  hasWatchesForMint(mint: string): boolean {
    const row = this.db
      .prepare('SELECT 1 AS found FROM device_watches WHERE mint = ? LIMIT 1')
      .get(mint) as { found: number } | undefined;
    return Boolean(row);
  }

  upsertDeviceWatch(params: {
    walletPubkey: string;
    pushToken: string | null;
    mint: string;
    poolAddress: string;
    thresholdPct: number;
    baselineReserveUsd: number;
    nowIso: string;
  }): DeviceWatchRow {
    this.db
      .prepare(
        `INSERT INTO device_watches (
          wallet_pubkey, push_token, mint, pool_address, threshold_pct,
          baseline_reserve_usd, baseline_at, alert_active, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
        ON CONFLICT(wallet_pubkey, mint) DO UPDATE SET
          push_token = COALESCE(excluded.push_token, device_watches.push_token),
          pool_address = excluded.pool_address,
          threshold_pct = excluded.threshold_pct,
          baseline_reserve_usd = CASE
            WHEN device_watches.pool_address != excluded.pool_address OR device_watches.baseline_reserve_usd <= 0
            THEN excluded.baseline_reserve_usd
            ELSE device_watches.baseline_reserve_usd
          END,
          baseline_at = CASE
            WHEN device_watches.pool_address != excluded.pool_address OR device_watches.baseline_at = ''
            THEN excluded.baseline_at
            ELSE device_watches.baseline_at
          END`
      )
      .run(
        params.walletPubkey,
        params.pushToken,
        params.mint,
        params.poolAddress,
        params.thresholdPct,
        params.baselineReserveUsd,
        params.nowIso,
        params.nowIso
      );

    return this.db
      .prepare(
        'SELECT * FROM device_watches WHERE wallet_pubkey = ? AND mint = ?'
      )
      .get(params.walletPubkey, params.mint) as DeviceWatchRow;
  }

  deleteDeviceWatch(walletPubkey: string, mint: string): number {
    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `DELETE FROM watch_alert_deliveries
           WHERE watch_id IN (
             SELECT id FROM device_watches WHERE wallet_pubkey = ? AND mint = ?
           )`
        )
        .run(walletPubkey, mint);
      const info = this.db
        .prepare('DELETE FROM device_watches WHERE wallet_pubkey = ? AND mint = ?')
        .run(walletPubkey, mint);
      return info.changes;
    });
    return tx();
  }

  getWatchesForWallet(walletPubkey: string): DeviceWatchRow[] {
    return this.db
      .prepare(
        'SELECT * FROM device_watches WHERE wallet_pubkey = ? ORDER BY created_at DESC'
      )
      .all(walletPubkey) as DeviceWatchRow[];
  }

  getWatchesForPool(poolAddress: string): DeviceWatchRow[] {
    return this.db
      .prepare('SELECT * FROM device_watches WHERE pool_address = ?')
      .all(poolAddress) as DeviceWatchRow[];
  }

  markWatchAlertDelivered(
    watchId: number,
    alertedAt: string,
    expectedPoolAddress?: string,
    expectedBaselineAt?: string
  ): boolean {
    if (expectedPoolAddress !== undefined && expectedBaselineAt !== undefined) {
      const info = this.db
        .prepare(
          `UPDATE device_watches
           SET alert_active = 1, last_alerted_at = ?, last_attempt_at = ?
           WHERE id = ? AND pool_address = ? AND baseline_at = ?`
        )
        .run(alertedAt, alertedAt, watchId, expectedPoolAddress, expectedBaselineAt);
      return info.changes > 0;
    }
    const info = this.db
      .prepare(
        'UPDATE device_watches SET alert_active = 1, last_alerted_at = ?, last_attempt_at = ? WHERE id = ?'
      )
      .run(alertedAt, alertedAt, watchId);
    return info.changes > 0;
  }

  markWatchAlertAttemptFailed(
    watchId: number,
    attemptedAt: string,
    expectedPoolAddress?: string,
    expectedBaselineAt?: string
  ): boolean {
    if (expectedPoolAddress !== undefined && expectedBaselineAt !== undefined) {
      const info = this.db
        .prepare(
          `UPDATE device_watches
           SET last_attempt_at = ?
           WHERE id = ? AND pool_address = ? AND baseline_at = ?`
        )
        .run(attemptedAt, watchId, expectedPoolAddress, expectedBaselineAt);
      return info.changes > 0;
    }
    const info = this.db
      .prepare('UPDATE device_watches SET last_attempt_at = ? WHERE id = ?')
      .run(attemptedAt, watchId);
    return info.changes > 0;
  }

  rearmWatchAlert(
    watchId: number,
    expectedPoolAddress?: string,
    expectedBaselineAt?: string
  ): boolean {
    const tx = this.db.transaction(() => {
      const info =
        expectedPoolAddress !== undefined && expectedBaselineAt !== undefined
          ? this.db
              .prepare(
                `UPDATE device_watches
                 SET alert_active = 0
                 WHERE id = ? AND pool_address = ? AND baseline_at = ?`
              )
              .run(watchId, expectedPoolAddress, expectedBaselineAt)
          : this.db
              .prepare('UPDATE device_watches SET alert_active = 0 WHERE id = ?')
              .run(watchId);
      if (info.changes > 0) {
        this.db
          .prepare('DELETE FROM watch_alert_deliveries WHERE watch_id = ?')
          .run(watchId);
      }
      return info.changes > 0;
    });
    return tx();
  }

  getWatchEpisodeDeliveries(
    watchId: number,
    poolAddress: string,
    baselineAt: string
  ): WatchAlertDeliveryRow[] {
    return this.db
      .prepare(
        `SELECT * FROM watch_alert_deliveries
         WHERE watch_id = ? AND pool_address = ? AND baseline_at = ?`
      )
      .all(watchId, poolAddress, baselineAt) as WatchAlertDeliveryRow[];
  }

  upsertWatchEpisodeDelivery(params: {
    watchId: number;
    poolAddress: string;
    baselineAt: string;
    pushToken: string;
    status: 'delivered' | 'failed';
    lastAttemptAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO watch_alert_deliveries (
          watch_id, pool_address, baseline_at, push_token, status, last_attempt_at
        ) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(watch_id, pool_address, baseline_at, push_token) DO UPDATE SET
          status = excluded.status,
          last_attempt_at = excluded.last_attempt_at`
      )
      .run(
        params.watchId,
        params.poolAddress,
        params.baselineAt,
        params.pushToken,
        params.status,
        params.lastAttemptAt
      );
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

  /**
   * Atomically claims an unused, unexpired nonce to prevent concurrent replay races.
   */
  claimAuthNonce(nonce: string, walletPubkey: string, nowIso: string): boolean {
    const info = this.db
      .prepare(
        `UPDATE auth_nonces
         SET used_at = ?
         WHERE nonce = ? AND wallet_pubkey = ? AND used_at IS NULL AND expires_at >= ?`
      )
      .run(nowIso, nonce, walletPubkey, nowIso);
    return info.changes === 1;
  }

  createDeviceSession(params: {
    sessionToken: string;
    walletPubkey: string;
    pushToken: string | null;
    nowIso: string;
    expiresAt?: string;
  }): DeviceSessionRow {
    const expiresAt =
      params.expiresAt ||
      new Date(new Date(params.nowIso).getTime() + SESSION_TTL_MS).toISOString();

    const tx = this.db.transaction(() => {
      // A physical installation's push token belongs to at most one active wallet on this device.
      // Unbind it from any prior wallet so switching wallets cannot leak old alerts.
      if (params.pushToken) {
        this.db
          .prepare(
            'UPDATE device_sessions SET push_token = NULL WHERE wallet_pubkey != ? AND push_token = ?'
          )
          .run(params.walletPubkey, params.pushToken);
        this.db
          .prepare(
            'UPDATE device_watches SET push_token = NULL WHERE wallet_pubkey != ? AND push_token = ?'
          )
          .run(params.walletPubkey, params.pushToken);
      }

      this.db
        .prepare(
          `INSERT INTO device_sessions (
            session_token, wallet_pubkey, push_token, verified_at, expires_at, last_seen_at
          ) VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          params.sessionToken,
          params.walletPubkey,
          params.pushToken,
          params.nowIso,
          expiresAt,
          params.nowIso
        );

      return this.db
        .prepare('SELECT * FROM device_sessions WHERE session_token = ?')
        .get(params.sessionToken) as DeviceSessionRow;
    });
    return tx();
  }

  getDeviceSession(sessionToken: string, nowIso = new Date().toISOString()): DeviceSessionRow | undefined {
    const session = this.db
      .prepare('SELECT * FROM device_sessions WHERE session_token = ?')
      .get(sessionToken) as DeviceSessionRow | undefined;
    if (!session) return undefined;
    if (!session.expires_at || session.expires_at <= nowIso) {
      this.db
        .prepare('DELETE FROM device_sessions WHERE session_token = ?')
        .run(sessionToken);
      return undefined;
    }
    return session;
  }

  getActivePushTokensForWallet(
    walletPubkey: string,
    nowIso = new Date().toISOString()
  ): string[] {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT push_token
         FROM device_sessions
         WHERE wallet_pubkey = ?
           AND push_token IS NOT NULL
           AND push_token != ''
           AND expires_at != ''
           AND expires_at > ?`
      )
      .all(walletPubkey, nowIso) as Array<{ push_token: string }>;
    return rows.map((r) => r.push_token);
  }

  updateSessionPushToken(sessionToken: string, pushToken: string, nowIso: string): boolean {
    const tx = this.db.transaction(() => {
      const session = this.getDeviceSession(sessionToken, nowIso);
      if (!session) return false;
      // Unbind this physical device token from any other wallet before binding here
      this.db
        .prepare(
          'UPDATE device_sessions SET push_token = NULL WHERE wallet_pubkey != ? AND push_token = ?'
        )
        .run(session.wallet_pubkey, pushToken);
      this.db
        .prepare(
          'UPDATE device_watches SET push_token = NULL WHERE wallet_pubkey != ? AND push_token = ?'
        )
        .run(session.wallet_pubkey, pushToken);
      this.db
        .prepare(
          'UPDATE device_sessions SET push_token = ?, last_seen_at = ? WHERE session_token = ?'
        )
        .run(pushToken, nowIso, sessionToken);
      // Only update watches whose fallback token belonged to THIS installation's prior token
      if (session.push_token && session.push_token !== pushToken) {
        this.db
          .prepare(
            'UPDATE device_watches SET push_token = ? WHERE wallet_pubkey = ? AND push_token = ?'
          )
          .run(pushToken, session.wallet_pubkey, session.push_token);
      }
      return true;
    });
    return tx();
  }

  revokeDeviceSession(sessionToken: string): boolean {
    const tx = this.db.transaction(() => {
      const session = this.db
        .prepare('SELECT * FROM device_sessions WHERE session_token = ?')
        .get(sessionToken) as DeviceSessionRow | undefined;
      if (!session) return false;

      this.db
        .prepare('DELETE FROM device_sessions WHERE session_token = ?')
        .run(sessionToken);

      if (session.push_token) {
        this.db
          .prepare(
            'UPDATE device_watches SET push_token = NULL WHERE wallet_pubkey = ? AND push_token = ?'
          )
          .run(session.wallet_pubkey, session.push_token);
      }
      return true;
    });
    return tx();
  }

  saveSwapIntent(intent: SwapIntentRow): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO swap_intents (
          tx_message_hash, wallet_pubkey, input_mint, output_mint,
          in_amount_raw, min_out_raw, last_valid_block_height, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        intent.tx_message_hash,
        intent.wallet_pubkey,
        intent.input_mint,
        intent.output_mint,
        intent.in_amount_raw,
        intent.min_out_raw,
        intent.last_valid_block_height,
        intent.created_at
      );
  }

  getSwapIntent(txMessageHash: string): SwapIntentRow | undefined {
    return this.db
      .prepare('SELECT * FROM swap_intents WHERE tx_message_hash = ?')
      .get(txMessageHash) as SwapIntentRow | undefined;
  }

  /**
   * Bounded retention cleanup: removes old snapshots (>14d), expired sessions/nonces,
   * old alert events (>30d), old swap intents (>24h), and orphaned 'scan' pools.
   */
  pruneOldRecords(now = new Date()): void {
    const nowIso = now.toISOString();
    const snapshotsCutoff = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000).toISOString();
    const eventsCutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const intentsCutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const staleScanCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();

    this.db
      .prepare(
        `DELETE FROM reserve_snapshots
         WHERE id IN (
           SELECT id FROM reserve_snapshots WHERE captured_at < ? LIMIT 5000
         )`
      )
      .run(snapshotsCutoff);
    this.db
      .prepare('DELETE FROM alert_events WHERE created_at < ?')
      .run(eventsCutoff);
    this.db
      .prepare('DELETE FROM auth_nonces WHERE expires_at < ?')
      .run(nowIso);
    this.db
      .prepare("DELETE FROM device_sessions WHERE expires_at = '' OR expires_at <= ?")
      .run(nowIso);
    this.db
      .prepare('DELETE FROM swap_intents WHERE created_at < ?')
      .run(intentsCutoff);
    this.db
      .prepare(
        `DELETE FROM watched_pools
         WHERE source = 'scan'
           AND last_checked_at < ?
           AND pool_address NOT IN (SELECT pool_address FROM device_watches)`
      )
      .run(staleScanCutoff);
    this.db
      .prepare(
        `DELETE FROM mint_pool_pins
         WHERE source = 'scan'
           AND pool_address NOT IN (SELECT pool_address FROM watched_pools)`
      )
      .run();
  }
}
