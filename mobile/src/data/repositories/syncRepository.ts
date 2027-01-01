import type { SqlDatabase } from '../sqlite/database';

export interface OutboxEvent {
  eventId: string;
  eventType: string;
  schemaVersion: number;
  payload: Record<string, unknown>;
  createdAt: string;
  attempts: number;
  nextAttemptAt: string | null;
  acknowledgedAt: string | null;
  status: 'pending' | 'accepted' | 'duplicate' | 'rejected';
  lastError: string | null;
}

interface OutboxRow {
  event_id: string;
  event_type: string;
  schema_version: number;
  payload_json: string;
  created_at: string;
  attempts: number;
  next_attempt_at: string | null;
  acknowledged_at: string | null;
  status: 'pending' | 'accepted' | 'duplicate' | 'rejected';
  last_error: string | null;
}

function mapOutboxRow(row: OutboxRow): OutboxEvent {
  return {
    eventId: row.event_id,
    eventType: row.event_type,
    schemaVersion: row.schema_version,
    payload: JSON.parse(row.payload_json) as Record<string, unknown>,
    createdAt: row.created_at,
    attempts: row.attempts,
    nextAttemptAt: row.next_attempt_at,
    acknowledgedAt: row.acknowledged_at,
    status: row.status,
    lastError: row.last_error,
  };
}

export interface RemoteChange {
  eventId: string;
  eventType: string;
  schemaVersion: number;
  payload: Record<string, unknown>;
}

const isText = (v: unknown): v is string => typeof v === 'string' && v !== '';
const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

export class SyncRepository {
  constructor(private readonly db: SqlDatabase) {}

  /**
   * Adds games finished on other devices and moves the cursor in the same transaction. XP, levels
   * and achievements are derived from the games, so no other event needs to be stored.
   * Returns the number of games added; games already on this device are skipped.
   */
  async applyRemoteChanges(
    changes: readonly RemoteChange[],
    nextCursor: string,
    nowIso: string,
  ): Promise<number> {
    return this.db.withTransactionAsync(async (tx) => {
      let added = 0;
      for (const { eventId, eventType, schemaVersion, payload: p } of changes) {
        if (eventType !== 'game_completed' || schemaVersion !== 1) continue;
        const { gameId, puzzleId, difficulty, outcome, startedAt, endedAt } = p;
        const { durationSeconds, mistakes, hintsUsed } = p;
        if (
          !isText(gameId) || !isText(puzzleId) || !isText(difficulty) || !isText(outcome) ||
          !isText(startedAt) || !isText(endedAt) ||
          !isCount(durationSeconds) || !isCount(mistakes) || !isCount(hintsUsed)
        ) {
          continue;
        }
        const res = await tx.runAsync(
          `INSERT OR IGNORE INTO completed_games (
            id, puzzle_id, difficulty, outcome, duration_seconds, mistakes,
            hints_used, is_daily_challenge, started_at, ended_at, result_event_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            gameId, puzzleId, difficulty, outcome, durationSeconds, mistakes,
            hintsUsed, p.isDailyChallenge === true ? 1 : 0, startedAt, endedAt, eventId,
          ],
        );
        added += res.changes;
      }
      await tx.runAsync(
        `INSERT INTO sync_metadata (key, value, updated_at) VALUES ('sync_cursor', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        [nextCursor, nowIso],
      );
      return added;
    });
  }

  async enqueue(event: {
    eventId: string;
    eventType: string;
    schemaVersion?: number;
    payload: Record<string, unknown>;
    createdAt: string;
  }): Promise<void> {
    await this.db.runAsync(
      `INSERT OR IGNORE INTO sync_outbox (event_id, event_type, schema_version, payload_json, created_at, status)
       VALUES (?, ?, ?, ?, ?, 'pending')`,
      [
        event.eventId,
        event.eventType,
        event.schemaVersion ?? 1,
        JSON.stringify(event.payload),
        event.createdAt,
      ],
    );
  }

  async getPendingBatch(limit = 25, nowIso: string = new Date().toISOString()): Promise<OutboxEvent[]> {
    const rows = await this.db.getAllAsync<OutboxRow>(
      `SELECT * FROM sync_outbox
       WHERE status = 'pending' AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
       ORDER BY created_at ASC
       LIMIT ?`,
      [nowIso, limit],
    );
    return rows.map(mapOutboxRow);
  }

  async countPending(): Promise<number> {
    const row = await this.db.getFirstAsync<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM sync_outbox WHERE status = 'pending'`,
    );
    return row?.cnt ?? 0;
  }

  async markAcknowledged(
    eventId: string,
    status: 'accepted' | 'duplicate' | 'rejected',
    acknowledgedAt: string,
    errorMessage: string | null = null,
  ): Promise<void> {
    await this.db.runAsync(
      `UPDATE sync_outbox
       SET status = ?, acknowledged_at = ?, last_error = ?, next_attempt_at = NULL
       WHERE event_id = ?`,
      [status, acknowledgedAt, errorMessage, eventId],
    );
  }

  async scheduleRetry(
    eventId: string,
    attempts: number,
    nextAttemptAt: string,
    lastError: string,
  ): Promise<void> {
    await this.db.runAsync(
      `UPDATE sync_outbox
       SET attempts = ?, next_attempt_at = ?, last_error = ?
       WHERE event_id = ?`,
      [attempts, nextAttemptAt, lastError, eventId],
    );
  }

  async getMetadata(key: string): Promise<string | null> {
    const row = await this.db.getFirstAsync<{ value: string }>(
      'SELECT value FROM sync_metadata WHERE key = ?',
      [key],
    );
    return row?.value ?? null;
  }

  async setMetadata(key: string, value: string, updatedAt: string = new Date().toISOString()): Promise<void> {
    await this.db.runAsync(
      `INSERT INTO sync_metadata (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [key, value, updatedAt],
    );
  }
}
