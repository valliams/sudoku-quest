import crypto from 'node:crypto';
import pg from 'pg';
import { calculateTrophies } from '../modules/leaderboard/rules.js';
import type {
  AdRewardSessionRecord,
  AuthIdentityRecord,
  AuthProvider,
  DataStore,
  GameRecord,
  HintCreditRecord,
  PlayerRecord,
  ProgressionLedgerEntry,
  RefreshSessionRecord,
  StoredSyncEvent,
  SyncEventInput,
} from './store.js';

const { Pool } = pg;

const UNIQUE_VIOLATION = '23505';

type NewIdentity = Parameters<DataStore['findOrCreatePlayerByIdentity']>[0];

function toIso(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

function mapPlayer(row: Record<string, unknown>): PlayerRecord {
  return {
    id: String(row['id']),
    createdAt: toIso(row['created_at']),
    updatedAt: toIso(row['updated_at']),
    status: row['status'] as PlayerRecord['status'],
    timezone: (row['timezone'] as string | null) ?? null,
    profileJson: (row['profile_json'] as Record<string, unknown>) ?? {},
  };
}

function mapIdentity(row: Record<string, unknown>): AuthIdentityRecord {
  return {
    id: String(row['id']),
    playerId: String(row['player_id']),
    provider: row['provider'] as AuthProvider,
    providerSubject: String(row['provider_subject']),
    email: (row['email'] as string | null) ?? null,
    createdAt: toIso(row['created_at']),
  };
}

function mapSession(row: Record<string, unknown>): RefreshSessionRecord {
  return {
    id: String(row['id']),
    playerId: String(row['player_id']),
    refreshTokenHash: String(row['refresh_token_hash']),
    deviceLabel: (row['device_label'] as string | null) ?? null,
    createdAt: toIso(row['created_at']),
    expiresAt: toIso(row['expires_at']),
    revokedAt: row['revoked_at'] ? toIso(row['revoked_at']) : null,
  };
}

function mapRewardSession(row: Record<string, unknown>): AdRewardSessionRecord {
  return {
    id: String(row['id']),
    playerId: String(row['player_id']),
    nonceHash: String(row['nonce_hash']),
    adProvider: String(row['ad_provider']),
    adUnitId: String(row['ad_unit_id']),
    platform: row['platform'] as 'ios' | 'android',
    status: row['status'] as AdRewardSessionRecord['status'],
    createdAt: toIso(row['created_at']),
    expiresAt: toIso(row['expires_at']),
    verifiedAt: row['verified_at'] ? toIso(row['verified_at']) : null,
    providerTransactionId: (row['provider_transaction_id'] as string | null) ?? null,
    providerPayloadHash: (row['provider_payload_hash'] as string | null) ?? null,
    rejectionReason: (row['rejection_reason'] as string | null) ?? null,
  };
}

function mapCredit(row: Record<string, unknown>): HintCreditRecord {
  return {
    id: String(row['id']),
    playerId: String(row['player_id']),
    source: row['source'] as HintCreditRecord['source'],
    rewardSessionId: (row['reward_session_id'] as string | null) ?? null,
    grantedAt: toIso(row['granted_at']),
    consumedAt: row['consumed_at'] ? toIso(row['consumed_at']) : null,
    consumedByEventId: (row['consumed_by_event_id'] as string | null) ?? null,
  };
}

function mapGame(row: Record<string, unknown>): GameRecord {
  return {
    id: String(row['id']),
    playerId: String(row['player_id']),
    sourceEventId: String(row['source_event_id']),
    puzzleId: String(row['puzzle_id']),
    difficulty: row['difficulty'] as GameRecord['difficulty'],
    outcome: row['outcome'] as GameRecord['outcome'],
    durationSeconds: Number(row['duration_seconds']),
    mistakes: Number(row['mistakes']),
    hintsUsed: Number(row['hints_used']),
    isDailyChallenge: Boolean(row['is_daily_challenge']),
    startedAt: toIso(row['started_at']),
    endedAt: toIso(row['ended_at']),
    createdAt: toIso(row['created_at']),
  };
}

function mapLedger(row: Record<string, unknown>): ProgressionLedgerEntry {
  return {
    id: String(row['id']),
    playerId: String(row['player_id']),
    sourceEventId: (row['source_event_id'] as string | null) ?? null,
    entryType: row['entry_type'] as ProgressionLedgerEntry['entryType'],
    referenceId: (row['reference_id'] as string | null) ?? null,
    amount: row['amount'] !== null && row['amount'] !== undefined ? Number(row['amount']) : null,
    metadata: (row['metadata'] as Record<string, unknown>) ?? {},
    createdAt: toIso(row['created_at']),
  };
}

export class PostgresStore implements DataStore {
  public readonly pool: pg.Pool;

  constructor(database: string | pg.Pool, onIdleError: (err: Error) => void = () => undefined) {
    this.pool =
      typeof database === 'string'
        ? new Pool({ connectionString: database, max: 15, connectionTimeoutMillis: 5000 })
        : database;
    // Without a listener, a database restart would crash the whole process. The pool reconnects.
    this.pool.on('error', onIdleError);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  async ping(): Promise<void> {
    await this.pool.query('SELECT 1');
  }

  private async withTx<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const res = await fn(client);
      await client.query('COMMIT');
      return res;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined); // Keep the original error.
      throw err;
    } finally {
      client.release();
    }
  }

  async findOrCreatePlayerByIdentity(params: NewIdentity) {
    try {
      return await this.findOrCreatePlayer(params);
    } catch (err) {
      // Two simultaneous first sign-ins: the other one created the player, so read it.
      if ((err as { code?: string }).code !== UNIQUE_VIOLATION) throw err;
      return this.findOrCreatePlayer(params);
    }
  }

  private findOrCreatePlayer(params: NewIdentity) {
    return this.withTx(async (client) => {
      const existing = await client.query(
        `SELECT * FROM auth_identities WHERE provider = $1 AND provider_subject = $2`,
        [params.provider, params.providerSubject],
      );

      if (existing.rows[0]) {
        const identity = mapIdentity(existing.rows[0]);
        const playerRes = await client.query(`SELECT * FROM players WHERE id = $1`, [identity.playerId]);
        return {
          player: mapPlayer(playerRes.rows[0]!),
          identity,
          created: false,
        };
      }

      const playerId = crypto.randomUUID();
      const profile = params.displayName ? { displayName: params.displayName } : {};
      const playerRes = await client.query(
        `INSERT INTO players (id, created_at, updated_at, status, profile_json)
         VALUES ($1, $2, $2, 'active', $3::jsonb)
         RETURNING *`,
        [playerId, params.nowIso, JSON.stringify(profile)],
      );

      const identityId = crypto.randomUUID();
      const identityRes = await client.query(
        `INSERT INTO auth_identities (id, player_id, provider, provider_subject, email, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [identityId, playerId, params.provider, params.providerSubject, params.email, params.nowIso],
      );

      await client.query(
        `INSERT INTO sync_cursors (player_id, cursor, updated_at) VALUES ($1, 0, $2)`,
        [playerId, params.nowIso],
      );

      return {
        player: mapPlayer(playerRes.rows[0]!),
        identity: mapIdentity(identityRes.rows[0]!),
        created: true,
      };
    });
  }

  async getPlayerById(playerId: string): Promise<PlayerRecord | null> {
    const res = await this.pool.query(`SELECT * FROM players WHERE id = $1`, [playerId]);
    return res.rows[0] ? mapPlayer(res.rows[0]) : null;
  }

  async getPlayerIdentities(playerId: string): Promise<AuthIdentityRecord[]> {
    const res = await this.pool.query(`SELECT * FROM auth_identities WHERE player_id = $1`, [playerId]);
    return res.rows.map(mapIdentity);
  }

  async updatePlayerProfile(playerId: string, patch: Record<string, unknown>, nowIso: string): Promise<PlayerRecord | null> {
    const res = await this.pool.query(
      `UPDATE players
       SET profile_json = profile_json || $2::jsonb, updated_at = $3
       WHERE id = $1
       RETURNING *`,
      [playerId, JSON.stringify(patch), nowIso],
    );
    return res.rows[0] ? mapPlayer(res.rows[0]) : null;
  }

  async createRefreshSession(params: {
    playerId: string;
    refreshTokenHash: string;
    deviceLabel: string | null;
    expiresAt: string;
    nowIso: string;
  }): Promise<RefreshSessionRecord> {
    const id = crypto.randomUUID();
    const res = await this.pool.query(
      `INSERT INTO refresh_sessions (id, player_id, refresh_token_hash, device_label, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [id, params.playerId, params.refreshTokenHash, params.deviceLabel, params.nowIso, params.expiresAt],
    );
    return mapSession(res.rows[0]!);
  }

  async rotateRefreshSession(params: {
    oldTokenHash: string;
    newTokenHash: string;
    newExpiresAt: string;
    nowIso: string;
  }) {
    return this.withTx(async (client) => {
      const existing = await client.query(
        `SELECT * FROM refresh_sessions WHERE refresh_token_hash = $1 FOR UPDATE`,
        [params.oldTokenHash],
      );
      const row = existing.rows[0];
      if (!row) return null;

      const session = mapSession(row);
      if (session.revokedAt !== null || Date.parse(session.expiresAt) <= Date.parse(params.nowIso)) {
        // Possible replay attack — revoke all sessions for this player.
        if (session.revokedAt !== null) {
          await client.query(
            `UPDATE refresh_sessions SET revoked_at = $2 WHERE player_id = $1 AND revoked_at IS NULL`,
            [session.playerId, params.nowIso],
          );
        }
        return null;
      }

      await client.query(`UPDATE refresh_sessions SET revoked_at = $2 WHERE id = $1`, [
        session.id,
        params.nowIso,
      ]);

      const newId = crypto.randomUUID();
      const inserted = await client.query(
        `INSERT INTO refresh_sessions (id, player_id, refresh_token_hash, device_label, created_at, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [newId, session.playerId, params.newTokenHash, session.deviceLabel, params.nowIso, params.newExpiresAt],
      );

      return { playerId: session.playerId, session: mapSession(inserted.rows[0]!) };
    });
  }

  async revokeRefreshSession(tokenHash: string, nowIso: string): Promise<boolean> {
    const res = await this.pool.query(
      `UPDATE refresh_sessions SET revoked_at = $2 WHERE refresh_token_hash = $1 AND revoked_at IS NULL`,
      [tokenHash, nowIso],
    );
    return (res.rowCount ?? 0) > 0;
  }

  async revokeAllPlayerSessions(playerId: string, nowIso: string): Promise<void> {
    await this.pool.query(
      `UPDATE refresh_sessions SET revoked_at = $2 WHERE player_id = $1 AND revoked_at IS NULL`,
      [playerId, nowIso],
    );
  }

  async deleteAccount(playerId: string, nowIso: string): Promise<void> {
    await this.withTx(async (client) => {
      await client.query(
        `INSERT INTO account_deletion_requests (id, player_id, requested_at, completed_at, status)
         VALUES ($1, $2, $3, $3, 'completed')`,
        [crypto.randomUUID(), playerId, nowIso],
      );
      await client.query(`DELETE FROM players WHERE id = $1`, [playerId]);
    });
  }

  async getSyncCursor(playerId: string): Promise<number> {
    const res = await this.pool.query(`SELECT cursor FROM sync_cursors WHERE player_id = $1`, [playerId]);
    return res.rows[0] ? Number(res.rows[0]['cursor']) : 0;
  }

  async ingestSyncEvent(params: {
    event: SyncEventInput;
    nowIso: string;
    gameRecord?: Omit<GameRecord, 'createdAt'>;
    ledgerEntry?: Omit<ProgressionLedgerEntry, 'createdAt'>;
    freeHintDate?: string;
    freeHintGameId?: string;
  }) {
    return this.withTx(async (client) => {
      // One event at a time per player: sequence numbers must become visible in order, or a device
      // downloading in between would move its cursor past an event that is not committed yet.
      await client.query(`SELECT 1 FROM sync_cursors WHERE player_id = $1 FOR UPDATE`, [params.event.playerId]);
      const inserted = await client.query(
        `INSERT INTO sync_events (event_id, player_id, event_type, schema_version, payload, client_created_at, received_at, processing_status)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, 'accepted')
         ON CONFLICT (event_id) DO NOTHING
         RETURNING seq`,
        [
          params.event.eventId,
          params.event.playerId,
          params.event.eventType,
          params.event.schemaVersion,
          JSON.stringify(params.event.payload),
          params.event.clientCreatedAt,
          params.nowIso,
        ],
      );
      if (!inserted.rows[0]) {
        const existing = await client.query(
          `SELECT seq, player_id FROM sync_events WHERE event_id = $1`,
          [params.event.eventId],
        );
        if (String(existing.rows[0]!['player_id']) !== params.event.playerId) {
          return { status: 'rejected' as const, rejectionCode: 'OWNERSHIP_CONFLICT', seq: 0 };
        }
        return { status: 'duplicate' as const, seq: Number(existing.rows[0]!['seq']) };
      }
      const seq = Number(inserted.rows[0]['seq']);

      if (params.gameRecord) {
        const g = params.gameRecord;
        await client.query(
          `INSERT INTO game_records (
            id, player_id, source_event_id, puzzle_id, difficulty, outcome,
            duration_seconds, mistakes, hints_used, is_daily_challenge, started_at, ended_at, created_at, trophies
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,
            -- The same puzzle solved on two devices counts once.
            CASE WHEN EXISTS (
              SELECT 1 FROM game_records WHERE player_id = $2 AND puzzle_id = $4 AND trophies > 0
            ) THEN 0 ELSE $14::int END)
          ON CONFLICT DO NOTHING`,
          [
            g.id,
            g.playerId,
            g.sourceEventId,
            g.puzzleId,
            g.difficulty,
            g.outcome,
            g.durationSeconds,
            g.mistakes,
            g.hintsUsed,
            g.isDailyChallenge,
            g.startedAt,
            g.endedAt,
            params.nowIso,
            calculateTrophies(g, params.nowIso),
          ],
        );
      }

      if (params.ledgerEntry) {
        const l = params.ledgerEntry;
        await client.query(
          `INSERT INTO progression_ledger (id, player_id, source_event_id, entry_type, reference_id, amount, metadata, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8)
           ON CONFLICT DO NOTHING`,
          [
            l.id,
            l.playerId,
            l.sourceEventId,
            l.entryType,
            l.referenceId,
            l.amount,
            JSON.stringify(l.metadata),
            params.nowIso,
          ],
        );
      }

      if (params.freeHintDate && params.freeHintGameId) {
        await client.query(
          `INSERT INTO daily_hint_entitlements (id, player_id, entitlement_date, free_hint_claimed_at, created_at)
           VALUES ($1, $2, $3, $4, $4)
           ON CONFLICT (player_id, entitlement_date) DO UPDATE
             SET free_hint_claimed_at = COALESCE(daily_hint_entitlements.free_hint_claimed_at, EXCLUDED.free_hint_claimed_at)`,
          [crypto.randomUUID(), params.event.playerId, params.freeHintDate, params.nowIso],
        );
        await client.query(
          `INSERT INTO hint_usage (id, player_id, event_id, game_id, source, entitlement_date, hint_credit_id, used_at)
           VALUES ($1, $2, $3, $4, 'daily_free', $5, NULL, $6)
           ON CONFLICT DO NOTHING`,
          [
            crypto.randomUUID(),
            params.event.playerId,
            params.event.eventId,
            params.freeHintGameId,
            params.freeHintDate,
            params.nowIso,
          ],
        );
      }

      await client.query(
        `INSERT INTO sync_cursors (player_id, cursor, updated_at)
         VALUES ($1, $2, $3)
         ON CONFLICT (player_id) DO UPDATE SET cursor = GREATEST(sync_cursors.cursor, EXCLUDED.cursor), updated_at = EXCLUDED.updated_at`,
        [params.event.playerId, seq, params.nowIso],
      );

      return { status: 'accepted' as const, seq };
    });
  }

  async listSyncChanges(playerId: string, afterSeq: number, limit: number) {
    const res = await this.pool.query(
      `SELECT * FROM sync_events WHERE player_id = $1 AND seq > $2 ORDER BY seq ASC LIMIT $3`,
      [playerId, afterSeq, limit],
    );
    const events: StoredSyncEvent[] = res.rows.map((r) => ({
      seq: Number(r['seq']),
      eventId: String(r['event_id']),
      playerId: String(r['player_id']),
      eventType: String(r['event_type']),
      schemaVersion: Number(r['schema_version']),
      payload: (r['payload'] as Record<string, unknown>) ?? {},
      clientCreatedAt: toIso(r['client_created_at']),
      receivedAt: toIso(r['received_at']),
      processingStatus: r['processing_status'] as StoredSyncEvent['processingStatus'],
      rejectionCode: (r['rejection_code'] as string | null) ?? null,
    }));
    const nextSeq = events.length > 0 ? events[events.length - 1]!.seq : afterSeq;
    return { events, nextSeq };
  }

  async listGameRecords(playerId: string, limit: number, offset: number): Promise<GameRecord[]> {
    const res = await this.pool.query(
      `SELECT * FROM game_records WHERE player_id = $1 ORDER BY ended_at DESC LIMIT $2 OFFSET $3`,
      [playerId, limit, offset],
    );
    return res.rows.map(mapGame);
  }

  async listAllGameRecords(playerId: string): Promise<GameRecord[]> {
    const res = await this.pool.query(
      `SELECT * FROM game_records WHERE player_id = $1 ORDER BY ended_at ASC`,
      [playerId],
    );
    return res.rows.map(mapGame);
  }

  async listLedgerEntries(playerId: string): Promise<ProgressionLedgerEntry[]> {
    const res = await this.pool.query(
      `SELECT * FROM progression_ledger WHERE player_id = $1 ORDER BY created_at ASC`,
      [playerId],
    );
    return res.rows.map(mapLedger);
  }

  async isDailyFreeHintAvailable(playerId: string, entitlementDate: string): Promise<boolean> {
    const res = await this.pool.query(
      `SELECT free_hint_claimed_at FROM daily_hint_entitlements
       WHERE player_id = $1 AND entitlement_date = $2`,
      [playerId, entitlementDate],
    );
    if (!res.rows[0]) return true;
    return res.rows[0]['free_hint_claimed_at'] === null;
  }

  async claimDailyFreeHint(params: {
    playerId: string;
    entitlementDate: string;
    usageEventId: string;
    gameId: string;
    nowIso: string;
  }) {
    return this.withTx(async (client) => {
      const dupEvent = await client.query(
        `SELECT id FROM hint_usage WHERE event_id = $1 AND player_id = $2`,
        [params.usageEventId, params.playerId],
      );
      if (dupEvent.rows[0]) {
        return { outcome: 'duplicate_event' as const };
      }

      await client.query(
        `INSERT INTO daily_hint_entitlements (id, player_id, entitlement_date, free_hint_claimed_at, created_at)
         VALUES ($1, $2, $3, NULL, $4)
         ON CONFLICT (player_id, entitlement_date) DO NOTHING`,
        [crypto.randomUUID(), params.playerId, params.entitlementDate, params.nowIso],
      );

      const claimed = await client.query(
        `UPDATE daily_hint_entitlements
         SET free_hint_claimed_at = $3
         WHERE player_id = $1 AND entitlement_date = $2 AND free_hint_claimed_at IS NULL
         RETURNING id`,
        [params.playerId, params.entitlementDate, params.nowIso],
      );
      if (claimed.rowCount === 0) {
        return { outcome: 'already_claimed' as const };
      }

      await client.query(
        `INSERT INTO hint_usage (id, player_id, event_id, game_id, source, entitlement_date, hint_credit_id, used_at)
         VALUES ($1, $2, $3, $4, 'daily_free', $5, NULL, $6)`,
        [
          crypto.randomUUID(),
          params.playerId,
          params.usageEventId,
          params.gameId,
          params.entitlementDate,
          params.nowIso,
        ],
      );

      return { outcome: 'claimed' as const };
    });
  }

  async createAdRewardSession(params: {
    id: string;
    playerId: string;
    nonceHash: string;
    adUnitId: string;
    platform: 'ios' | 'android';
    expiresAt: string;
    nowIso: string;
  }): Promise<AdRewardSessionRecord> {
    const res = await this.pool.query(
      `INSERT INTO ad_reward_sessions (id, player_id, nonce_hash, ad_provider, ad_unit_id, platform, status, created_at, expires_at)
       VALUES ($1, $2, $3, 'admob', $4, $5, 'pending', $6, $7)
       RETURNING *`,
      [params.id, params.playerId, params.nonceHash, params.adUnitId, params.platform, params.nowIso, params.expiresAt],
    );
    return mapRewardSession(res.rows[0]!);
  }

  async getAdRewardSessionForPlayer(sessionId: string, playerId: string) {
    const res = await this.pool.query(
      `SELECT * FROM ad_reward_sessions WHERE id = $1 AND player_id = $2`,
      [sessionId, playerId],
    );
    if (!res.rows[0]) return null;
    const session = mapRewardSession(res.rows[0]);
    const creditRes = await this.pool.query(
      `SELECT * FROM hint_credits WHERE reward_session_id = $1`,
      [session.id],
    );
    return {
      session,
      credit: creditRes.rows[0] ? mapCredit(creditRes.rows[0]) : null,
    };
  }

  async findAdRewardSessionByNonceHash(nonceHash: string): Promise<AdRewardSessionRecord | null> {
    const res = await this.pool.query(
      `SELECT * FROM ad_reward_sessions WHERE nonce_hash = $1`,
      [nonceHash],
    );
    return res.rows[0] ? mapRewardSession(res.rows[0]) : null;
  }

  async verifyAdRewardAndGrantCredit(params: {
    nonceHash: string;
    providerTransactionId: string;
    providerPayloadHash: string;
    expectedAdUnitId: string | null;
    nowIso: string;
  }) {
    return this.withTx(async (client) => {
      // Idempotency check on provider transaction ID first.
      const dupTx = await client.query(
        `SELECT s.id FROM ad_reward_sessions s WHERE s.provider_transaction_id = $1`,
        [params.providerTransactionId],
      );
      if (dupTx.rows[0]) {
        const creditRes = await client.query(
          `SELECT * FROM hint_credits WHERE reward_session_id = $1`,
          [dupTx.rows[0]['id']],
        );
        return {
          outcome: 'duplicate_transaction' as const,
          credit: creditRes.rows[0] ? mapCredit(creditRes.rows[0]) : undefined,
        };
      }

      const sessionRes = await client.query(
        `SELECT * FROM ad_reward_sessions WHERE nonce_hash = $1 FOR UPDATE`,
        [params.nonceHash],
      );
      if (!sessionRes.rows[0]) {
        return { outcome: 'session_not_found' as const };
      }

      const session = mapRewardSession(sessionRes.rows[0]);
      if (session.status === 'verified') {
        const creditRes = await client.query(
          `SELECT * FROM hint_credits WHERE reward_session_id = $1`,
          [session.id],
        );
        return {
          outcome: 'duplicate_transaction' as const,
          credit: creditRes.rows[0] ? mapCredit(creditRes.rows[0]) : undefined,
        };
      }
      if (session.status === 'rejected') {
        return { outcome: 'already_rejected' as const };
      }
      if (session.status === 'expired' || Date.parse(session.expiresAt) <= Date.parse(params.nowIso)) {
        await client.query(`UPDATE ad_reward_sessions SET status = 'expired' WHERE id = $1`, [session.id]);
        return { outcome: 'session_expired' as const };
      }
      if (params.expectedAdUnitId && session.adUnitId !== params.expectedAdUnitId) {
        await client.query(
          `UPDATE ad_reward_sessions SET status = 'rejected', rejection_reason = 'ad_unit_mismatch' WHERE id = $1`,
          [session.id],
        );
        return { outcome: 'ad_unit_mismatch' as const };
      }

      await client.query(
        `UPDATE ad_reward_sessions
         SET status = 'verified', verified_at = $2, provider_transaction_id = $3, provider_payload_hash = $4
         WHERE id = $1`,
        [session.id, params.nowIso, params.providerTransactionId, params.providerPayloadHash],
      );

      const creditRes = await client.query(
        `INSERT INTO hint_credits (id, player_id, source, reward_session_id, granted_at)
         VALUES ($1, $2, 'rewarded_ad', $3, $4)
         RETURNING *`,
        [crypto.randomUUID(), session.playerId, session.id, params.nowIso],
      );

      return { outcome: 'verified' as const, credit: mapCredit(creditRes.rows[0]!) };
    });
  }

  async markAdRewardSessionRejected(nonceHash: string, reason: string, _nowIso: string): Promise<void> {
    await this.pool.query(
      `UPDATE ad_reward_sessions
       SET status = 'rejected', rejection_reason = $2
       WHERE nonce_hash = $1 AND status = 'pending'`,
      [nonceHash, reason],
    );
  }

  async consumeHintCredit(params: {
    playerId: string;
    creditId: string;
    usageEventId: string;
    gameId: string;
    nowIso: string;
  }) {
    return this.withTx(async (client) => {
      const creditRes = await client.query(
        `SELECT * FROM hint_credits WHERE id = $1 AND player_id = $2 FOR UPDATE`,
        [params.creditId, params.playerId],
      );
      if (!creditRes.rows[0]) {
        return { outcome: 'not_found' as const };
      }
      const credit = mapCredit(creditRes.rows[0]);
      if (credit.consumedByEventId === params.usageEventId) {
        return { outcome: 'duplicate_event' as const };
      }
      if (credit.consumedAt !== null) {
        return { outcome: 'already_consumed' as const };
      }

      await client.query(
        `UPDATE hint_credits SET consumed_at = $2, consumed_by_event_id = $3 WHERE id = $1`,
        [credit.id, params.nowIso, params.usageEventId],
      );

      await client.query(
        `INSERT INTO hint_usage (id, player_id, event_id, game_id, source, entitlement_date, hint_credit_id, used_at)
         VALUES ($1, $2, $3, $4, 'rewarded', NULL, $5, $6)`,
        [crypto.randomUUID(), params.playerId, params.usageEventId, params.gameId, credit.id, params.nowIso],
      );

      return { outcome: 'consumed' as const };
    });
  }

  async countAvailableHintCredits(playerId: string): Promise<number> {
    const res = await this.pool.query(
      `SELECT COUNT(*) AS cnt FROM hint_credits WHERE player_id = $1 AND consumed_at IS NULL`,
      [playerId],
    );
    return Number(res.rows[0]?.['cnt'] ?? 0);
  }

  async listAvailableHintCredits(playerId: string): Promise<HintCreditRecord[]> {
    const res = await this.pool.query(
      `SELECT * FROM hint_credits WHERE player_id = $1 AND consumed_at IS NULL ORDER BY granted_at, id`,
      [playerId],
    );
    return res.rows.map(mapCredit);
  }
}
