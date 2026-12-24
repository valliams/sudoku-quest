export interface SqlMigration {
  version: number;
  name: string;
  sql: string;
}

export const SQLITE_MIGRATIONS: readonly SqlMigration[] = [
  {
    version: 1,
    name: 'initial_schema',
    sql: `
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS local_player (
        id TEXT PRIMARY KEY,
        cloud_player_id TEXT NULL,
        account_status TEXT NOT NULL DEFAULT 'guest' CHECK (account_status IN ('guest','linked')),
        display_name TEXT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS active_games (
        id TEXT PRIMARY KEY,
        puzzle_id TEXT NOT NULL,
        difficulty TEXT NOT NULL CHECK (difficulty IN ('easy','medium','hard','expert','master')),
        puzzle_json TEXT NOT NULL,
        solution_json TEXT NOT NULL,
        board_json TEXT NOT NULL,
        notes_json TEXT NOT NULL,
        undo_stack_json TEXT NOT NULL DEFAULT '[]',
        redo_stack_json TEXT NOT NULL DEFAULT '[]',
        hinted_indices_json TEXT NOT NULL DEFAULT '[]',
        mistakes INTEGER NOT NULL DEFAULT 0,
        lives_remaining INTEGER NOT NULL DEFAULT 3,
        hints_used INTEGER NOT NULL DEFAULT 0,
        elapsed_seconds INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL CHECK (status IN ('active','paused','completed','failed','abandoned')),
        generator_version TEXT NOT NULL,
        seed TEXT NOT NULL,
        is_daily_challenge INTEGER NOT NULL DEFAULT 0,
        daily_date TEXT NULL,
        started_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS game_events (
        id TEXT PRIMARY KEY,
        game_id TEXT NOT NULL REFERENCES active_games(id),
        event_type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        sync_state TEXT NOT NULL DEFAULT 'pending'
      );

      CREATE TABLE IF NOT EXISTS completed_games (
        id TEXT PRIMARY KEY,
        puzzle_id TEXT NOT NULL,
        difficulty TEXT NOT NULL CHECK (difficulty IN ('easy','medium','hard','expert','master')),
        outcome TEXT NOT NULL CHECK (outcome IN ('completed','failed','abandoned')),
        duration_seconds INTEGER NOT NULL,
        mistakes INTEGER NOT NULL,
        hints_used INTEGER NOT NULL,
        is_daily_challenge INTEGER NOT NULL DEFAULT 0,
        started_at TEXT NOT NULL,
        ended_at TEXT NOT NULL,
        result_event_id TEXT NOT NULL UNIQUE
      );

      CREATE TABLE IF NOT EXISTS statistics_cache (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        stats_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS achievements_cache (
        achievement_id TEXT PRIMARY KEY,
        unlocked_at TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'local'
      );

      CREATE TABLE IF NOT EXISTS hint_entitlement_cache (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        entitlement_date TEXT NOT NULL,
        free_hint_available INTEGER NOT NULL,
        server_time TEXT NOT NULL,
        next_reset_at TEXT NOT NULL,
        fetched_at TEXT NOT NULL,
        cache_expires_at TEXT NOT NULL,
        policy TEXT NOT NULL DEFAULT 'UTC',
        signature_or_integrity_token TEXT NULL
      );

      CREATE TABLE IF NOT EXISTS local_reward_credits (
        credit_id TEXT PRIMARY KEY,
        reward_session_id TEXT NOT NULL UNIQUE,
        granted_at TEXT NOT NULL,
        consumed_at TEXT NULL,
        consumed_by_event_id TEXT NULL UNIQUE
      );

      CREATE TABLE IF NOT EXISTS hint_usage_events (
        id TEXT PRIMARY KEY,
        game_id TEXT NOT NULL,
        hint_source TEXT NOT NULL CHECK (hint_source IN ('daily_free','rewarded')),
        entitlement_date TEXT NULL,
        reward_credit_id TEXT NULL,
        consumed_at TEXT NOT NULL,
        sync_state TEXT NOT NULL DEFAULT 'pending'
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_one_local_free_hint_per_day
        ON hint_usage_events(entitlement_date)
        WHERE hint_source = 'daily_free' AND entitlement_date IS NOT NULL;

      CREATE TABLE IF NOT EXISTS sync_outbox (
        event_id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        schema_version INTEGER NOT NULL DEFAULT 1,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        next_attempt_at TEXT NULL,
        acknowledged_at TEXT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','duplicate','rejected')),
        last_error TEXT NULL
      );

      CREATE TABLE IF NOT EXISTS sync_metadata (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS local_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_completed_games_ended_at
        ON completed_games(ended_at DESC);

      CREATE INDEX IF NOT EXISTS idx_sync_outbox_pending
        ON sync_outbox(status, next_attempt_at, created_at);
    `,
  },
];
