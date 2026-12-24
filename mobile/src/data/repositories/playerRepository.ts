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

  async linkCloudAccount(
    localId: string,
    cloudPlayerId: string,
    displayName: string | null,
    nowIso: string = new Date().toISOString(),
  ): Promise<void> {
    await this.db.runAsync(
      `UPDATE local_player
       SET cloud_player_id = ?, account_status = 'linked', display_name = ?, updated_at = ?
       WHERE id = ?`,
      [cloudPlayerId, displayName, nowIso, localId],
    );
  }

  async unlinkToGuest(localId: string, nowIso: string = new Date().toISOString()): Promise<void> {
    await this.db.runAsync(
      `UPDATE local_player
       SET cloud_player_id = NULL, account_status = 'guest', display_name = NULL, updated_at = ?
       WHERE id = ?`,
      [nowIso, localId],
    );
  }
}
