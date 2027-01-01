import type { SqlDatabase, SqlExecutor } from '../sqlite/database';
import type { HintEntitlementSnapshot } from '../../domain/gameplay/types';

export interface LocalRewardCredit {
  creditId: string;
  rewardSessionId: string;
  grantedAt: string;
  consumedAt: string | null;
  consumedByEventId: string | null;
}

interface EntitlementRow {
  entitlement_date: string;
  free_hint_available: number;
  server_time: string;
  next_reset_at: string;
  fetched_at: string;
  cache_expires_at: string;
  policy: string;
  signature_or_integrity_token: string | null;
}

interface RewardCreditRow {
  credit_id: string;
  reward_session_id: string;
  granted_at: string;
  consumed_at: string | null;
  consumed_by_event_id: string | null;
}

/** Extra writes committed or rolled back together with the hint consumption. */
export type AlongsideWrite = (tx: SqlExecutor) => Promise<void>;

export class HintRepository {
  constructor(private readonly db: SqlDatabase) {}

  async saveEntitlementCache(snapshot: HintEntitlementSnapshot): Promise<void> {
    await this.db.runAsync(
      `INSERT INTO hint_entitlement_cache (
        id, entitlement_date, free_hint_available, server_time,
        next_reset_at, fetched_at, cache_expires_at, policy, signature_or_integrity_token
      ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        entitlement_date = excluded.entitlement_date,
        free_hint_available = excluded.free_hint_available,
        server_time = excluded.server_time,
        next_reset_at = excluded.next_reset_at,
        fetched_at = excluded.fetched_at,
        cache_expires_at = excluded.cache_expires_at,
        policy = excluded.policy,
        signature_or_integrity_token = excluded.signature_or_integrity_token`,
      [
        snapshot.entitlementDate,
        snapshot.freeHintAvailable ? 1 : 0,
        snapshot.serverTime,
        snapshot.nextResetAt,
        snapshot.fetchedAt,
        snapshot.cacheExpiresAt,
        snapshot.policy,
        snapshot.signatureOrIntegrityToken,
      ],
    );
  }

  async getEntitlementCache(): Promise<HintEntitlementSnapshot | null> {
    const row = await this.db.getFirstAsync<EntitlementRow>(
      'SELECT * FROM hint_entitlement_cache WHERE id = 1',
    );
    if (!row) return null;
    return {
      entitlementDate: row.entitlement_date,
      freeHintAvailable: row.free_hint_available === 1,
      serverTime: row.server_time,
      nextResetAt: row.next_reset_at,
      fetchedAt: row.fetched_at,
      cacheExpiresAt: row.cache_expires_at,
      policy: row.policy,
      signatureOrIntegrityToken: row.signature_or_integrity_token,
    };
  }

  async hasUsedFreeHintOnDate(entitlementDate: string): Promise<boolean> {
    const row = await this.db.getFirstAsync<{ id: string }>(
      `SELECT id FROM hint_usage_events
       WHERE hint_source = 'daily_free' AND entitlement_date = ?
       LIMIT 1`,
      [entitlementDate],
    );
    return row !== null;
  }

  /**
   * Transactionally records consumption of the daily free hint locally (idempotent by
   * unique partial index on `entitlement_date`) and enqueues `free_hint_used` in outbox.
   */
  async recordDailyFreeHintUsage(params: {
    usageEventId: string;
    gameId: string;
    entitlementDate: string;
    consumedAt: string;
  }, alongside?: AlongsideWrite): Promise<{ recorded: boolean; alreadyUsed: boolean }> {
    const { usageEventId, gameId, entitlementDate, consumedAt } = params;

    return this.db.withTransactionAsync(async (tx) => {
      const existingById = await tx.getFirstAsync<{ id: string }>(
        'SELECT id FROM hint_usage_events WHERE id = ?',
        [usageEventId],
      );
      if (existingById) {
        return { recorded: false, alreadyUsed: false };
      }

      const existingForDay = await tx.getFirstAsync<{ id: string }>(
        `SELECT id FROM hint_usage_events
         WHERE hint_source = 'daily_free' AND entitlement_date = ?`,
        [entitlementDate],
      );
      if (existingForDay) {
        return { recorded: false, alreadyUsed: true };
      }

      await tx.runAsync(
        `INSERT INTO hint_usage_events (id, game_id, hint_source, entitlement_date, reward_credit_id, consumed_at, sync_state)
         VALUES (?, ?, 'daily_free', ?, NULL, ?, 'pending')`,
        [usageEventId, gameId, entitlementDate, consumedAt],
      );

      await tx.runAsync(
        `UPDATE hint_entitlement_cache SET free_hint_available = 0 WHERE id = 1 AND entitlement_date = ?`,
        [entitlementDate],
      );

      await tx.runAsync(
        `INSERT OR IGNORE INTO sync_outbox (event_id, event_type, schema_version, payload_json, created_at, status)
         VALUES (?, 'free_hint_used', 1, ?, ?, 'pending')`,
        [
          usageEventId,
          JSON.stringify({ usageEventId, gameId, entitlementDate, consumedAt }),
          consumedAt,
        ],
      );

      await alongside?.(tx);
      return { recorded: true, alreadyUsed: false };
    });
  }

  /**
   * Stores a server-verified reward credit locally (ONLY called after backend returns
   * `status: 'verified'` for a reward session).
   */
  async upsertVerifiedCredit(credit: {
    creditId: string;
    rewardSessionId: string;
    grantedAt: string;
  }): Promise<void> {
    await this.db.runAsync(
      `INSERT OR IGNORE INTO local_reward_credits (credit_id, reward_session_id, granted_at, consumed_at, consumed_by_event_id)
       VALUES (?, ?, ?, NULL, NULL)`,
      [credit.creditId, credit.rewardSessionId, credit.grantedAt],
    );
  }

  /**
   * Makes the unused credits match the server's list, so that hints earned or spent on another
   * device show up here. Credits already spent on this device are never brought back.
   */
  async replaceAvailableCredits(credits: readonly { id: string; grantedAt: string }[]): Promise<void> {
    await this.db.withTransactionAsync(async (tx) => {
      await tx.runAsync('DELETE FROM local_reward_credits WHERE consumed_at IS NULL');
      for (const { id, grantedAt } of credits) {
        // Coupon credits have no reward session; the column is required and unique.
        await tx.runAsync(
          `INSERT OR IGNORE INTO local_reward_credits (credit_id, reward_session_id, granted_at, consumed_at, consumed_by_event_id)
           VALUES (?, ?, ?, NULL, NULL)`,
          [id, id, grantedAt],
        );
      }
    });
  }

  async getAvailableCredits(): Promise<LocalRewardCredit[]> {
    const rows = await this.db.getAllAsync<RewardCreditRow>(
      `SELECT * FROM local_reward_credits WHERE consumed_at IS NULL ORDER BY granted_at ASC`,
    );
    return rows.map((r) => ({
      creditId: r.credit_id,
      rewardSessionId: r.reward_session_id,
      grantedAt: r.granted_at,
      consumedAt: r.consumed_at,
      consumedByEventId: r.consumed_by_event_id,
    }));
  }

  /**
   * Transactionally marks a single verified reward credit consumed and logs usage + outbox.
   */
  async consumeRewardCredit(params: {
    creditId: string;
    usageEventId: string;
    gameId: string;
    consumedAt: string;
  }, alongside?: AlongsideWrite): Promise<{ consumed: boolean; alreadyConsumedBySameEvent: boolean }> {
    const { creditId, usageEventId, gameId, consumedAt } = params;

    return this.db.withTransactionAsync(async (tx) => {
      const credit = await tx.getFirstAsync<RewardCreditRow>(
        'SELECT * FROM local_reward_credits WHERE credit_id = ?',
        [creditId],
      );
      if (!credit) {
        return { consumed: false, alreadyConsumedBySameEvent: false };
      }
      if (credit.consumed_by_event_id === usageEventId) {
        return { consumed: true, alreadyConsumedBySameEvent: true };
      }
      if (credit.consumed_at !== null) {
        return { consumed: false, alreadyConsumedBySameEvent: false };
      }

      const updateRes = await tx.runAsync(
        `UPDATE local_reward_credits
         SET consumed_at = ?, consumed_by_event_id = ?
         WHERE credit_id = ? AND consumed_at IS NULL`,
        [consumedAt, usageEventId, creditId],
      );
      if (updateRes.changes === 0) {
        return { consumed: false, alreadyConsumedBySameEvent: false };
      }

      await tx.runAsync(
        `INSERT OR IGNORE INTO hint_usage_events (id, game_id, hint_source, entitlement_date, reward_credit_id, consumed_at, sync_state)
         VALUES (?, ?, 'rewarded', NULL, ?, ?, 'pending')`,
        [usageEventId, gameId, creditId, consumedAt],
      );

      await tx.runAsync(
        `INSERT OR IGNORE INTO sync_outbox (event_id, event_type, schema_version, payload_json, created_at, status)
         VALUES (?, 'reward_hint_used', 1, ?, ?, 'pending')`,
        [
          usageEventId,
          JSON.stringify({ usageEventId, gameId, creditId, consumedAt }),
          consumedAt,
        ],
      );

      await alongside?.(tx);
      return { consumed: true, alreadyConsumedBySameEvent: false };
    });
  }
}
