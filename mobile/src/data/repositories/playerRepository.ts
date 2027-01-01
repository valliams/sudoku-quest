import type { SqlDatabase } from '../sqlite/database';

export interface LocalPlayer {
  id: string;
  cloudPlayerId: string | null;
  accountStatus: 'guest' | 'linked';
  displayName: string | null;
  createdAt: string;
  updatedAt: string;
}

interface LocalPlayerRow {
  id: string;
  cloud_player_id: string | null;
  account_status: 'guest' | 'linked';
  display_name: string | null;
  created_at: string;
  updated_at: string;
}

function mapRow(row: LocalPlayerRow): LocalPlayer {
  return {
    id: row.id,
    cloudPlayerId: row.cloud_player_id,
    accountStatus: row.account_status,
    displayName: row.display_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class PlayerRepository {
  constructor(private readonly db: SqlDatabase) {}

  async getOrCreateGuest(generateId: () => string, nowIso: string = new Date().toISOString()): Promise<LocalPlayer> {
    const existing = await this.db.getFirstAsync<LocalPlayerRow>(
      'SELECT * FROM local_player LIMIT 1',
    );
    if (existing) {
      return mapRow(existing);
    }

    const guestId = generateId();
    await this.db.runAsync(
      `INSERT INTO local_player (id, cloud_player_id, account_status, display_name, created_at, updated_at)
       VALUES (?, NULL, 'guest', NULL, ?, ?)`,
      [guestId, nowIso, nowIso],
    );
    return {
      id: guestId,
      cloudPlayerId: null,
      accountStatus: 'guest',
      displayName: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }

  async getPlayer(): Promise<LocalPlayer | null> {
    const row = await this.db.getFirstAsync<LocalPlayerRow>('SELECT * FROM local_player LIMIT 1');
    return row ? mapRow(row) : null;
  }

  /**
   * Links this device to an account. Guest progress is kept and uploaded by the next sync.
   * If the device was last linked to a different account, the games already backed up there are
   * removed first, so that two people's histories never mix.
   */
  async linkCloudAccount(
    localId: string,
    cloudPlayerId: string,
    displayName: string | null,
    nowIso: string = new Date().toISOString(),
  ): Promise<void> {
    await this.db.withTransactionAsync(async (tx) => {
      const last = await tx.getFirstAsync<{ value: string }>(
        `SELECT value FROM sync_metadata WHERE key = 'last_account_id'`,
      );
      if (last && last.value !== cloudPlayerId) {
        await tx.runAsync(
          `DELETE FROM completed_games WHERE result_event_id NOT IN (
             SELECT event_id FROM sync_outbox WHERE status IN ('pending', 'rejected')
           )`,
        );
        await tx.runAsync(`DELETE FROM sync_outbox WHERE status IN ('accepted', 'duplicate')`);
        await tx.runAsync(`DELETE FROM sync_metadata WHERE key IN ('sync_cursor', 'last_sync_at')`);
        await tx.runAsync('DELETE FROM local_reward_credits');
        await tx.runAsync('DELETE FROM hint_entitlement_cache');
      }
      await tx.runAsync(
        `INSERT INTO sync_metadata (key, value, updated_at) VALUES ('last_account_id', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        [cloudPlayerId, nowIso],
      );
      await tx.runAsync(
        `UPDATE local_player
         SET cloud_player_id = ?, account_status = 'linked', display_name = ?, updated_at = ?
         WHERE id = ?`,
        [cloudPlayerId, displayName, nowIso, localId],
      );
    });
  }

  async unlinkToGuest(localId: string, nowIso: string = new Date().toISOString()): Promise<void> {
    await this.db.withTransactionAsync(async (tx) => {
      await tx.runAsync(
        `UPDATE local_player
         SET cloud_player_id = NULL, account_status = 'guest', display_name = NULL, updated_at = ?
         WHERE id = ?`,
        [nowIso, localId],
      );
      // Extra hints belong to the account; signing in again brings them back.
      await tx.runAsync('DELETE FROM local_reward_credits WHERE consumed_at IS NULL');
    });
  }
}
