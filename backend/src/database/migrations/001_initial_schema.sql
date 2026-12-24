-- Sudoku Quest v2.0 — PostgreSQL Initial Schema
-- Matches sudoku_quest_database_schema.md

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS players (
  id UUID PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deletion_pending', 'deleted')),
  timezone TEXT NULL,
  profile_json JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS auth_identities (
  id UUID PRIMARY KEY,
  player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('google', 'apple')),
  provider_subject TEXT NOT NULL,
  email TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_subject),
  UNIQUE (player_id, provider)
);

CREATE TABLE IF NOT EXISTS refresh_sessions (
  id UUID PRIMARY KEY,
  player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  refresh_token_hash TEXT NOT NULL UNIQUE,
  device_label TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_refresh_sessions_player
  ON refresh_sessions(player_id)
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS sync_cursors (
  player_id UUID PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  cursor BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sync_events (
  seq BIGSERIAL NOT NULL,
  event_id UUID PRIMARY KEY,
  player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  schema_version INTEGER NOT NULL,
  payload JSONB NOT NULL,
  client_created_at TIMESTAMPTZ NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  processing_status TEXT NOT NULL CHECK (processing_status IN ('accepted', 'duplicate', 'rejected')),
  rejection_code TEXT NULL
);

CREATE INDEX IF NOT EXISTS idx_sync_events_player_seq
  ON sync_events(player_id, seq);

CREATE TABLE IF NOT EXISTS game_records (
  id UUID PRIMARY KEY,
  player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  source_event_id UUID NOT NULL UNIQUE REFERENCES sync_events(event_id),
  puzzle_id TEXT NOT NULL,
  difficulty TEXT NOT NULL CHECK (difficulty IN ('easy', 'medium', 'hard', 'expert', 'master')),
  outcome TEXT NOT NULL CHECK (outcome IN ('completed', 'failed', 'abandoned')),
  duration_seconds INTEGER NOT NULL CHECK (duration_seconds >= 0),
  mistakes INTEGER NOT NULL CHECK (mistakes >= 0 AND mistakes <= 3),
  hints_used INTEGER NOT NULL CHECK (hints_used >= 0),
  is_daily_challenge BOOLEAN NOT NULL DEFAULT FALSE,
  started_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_game_records_player_ended
  ON game_records(player_id, ended_at DESC);

CREATE TABLE IF NOT EXISTS progression_ledger (
  id UUID PRIMARY KEY,
  player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  source_event_id UUID NULL UNIQUE REFERENCES sync_events(event_id),
  entry_type TEXT NOT NULL CHECK (entry_type IN ('xp_earned', 'achievement_unlocked', 'streak_update', 'cosmetic_unlocked')),
  reference_id TEXT NULL,
  amount INTEGER NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_progression_ledger_player
  ON progression_ledger(player_id, entry_type);

CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_achievement_per_player
  ON progression_ledger(player_id, reference_id)
  WHERE entry_type = 'achievement_unlocked' AND reference_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS daily_hint_entitlements (
  id UUID PRIMARY KEY,
  player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  entitlement_date DATE NOT NULL,
  free_hint_claimed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (player_id, entitlement_date)
);

CREATE TABLE IF NOT EXISTS ad_reward_sessions (
  id UUID PRIMARY KEY,
  player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  nonce_hash TEXT NOT NULL UNIQUE,
  ad_provider TEXT NOT NULL DEFAULT 'admob',
  ad_unit_id TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'android' CHECK (platform IN ('ios', 'android')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'verified', 'expired', 'rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  verified_at TIMESTAMPTZ NULL,
  provider_transaction_id TEXT NULL UNIQUE,
  provider_payload_hash TEXT NULL,
  rejection_reason TEXT NULL
);

CREATE INDEX IF NOT EXISTS idx_ad_reward_sessions_player
  ON ad_reward_sessions(player_id, created_at DESC);

CREATE TABLE IF NOT EXISTS hint_credits (
  id UUID PRIMARY KEY,
  player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('rewarded_ad')),
  reward_session_id UUID NOT NULL UNIQUE REFERENCES ad_reward_sessions(id),
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  consumed_at TIMESTAMPTZ NULL,
  consumed_by_event_id UUID NULL UNIQUE
);

CREATE INDEX IF NOT EXISTS idx_hint_credits_player_available
  ON hint_credits(player_id, granted_at ASC)
  WHERE consumed_at IS NULL;

CREATE TABLE IF NOT EXISTS hint_usage (
  id UUID PRIMARY KEY,
  player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  event_id UUID NOT NULL UNIQUE,
  game_id UUID NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('daily_free', 'rewarded')),
  entitlement_date DATE NULL,
  hint_credit_id UUID NULL REFERENCES hint_credits(id),
  used_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS one_free_hint_per_player_day
  ON hint_usage(player_id, entitlement_date)
  WHERE source = 'daily_free';

CREATE TABLE IF NOT EXISTS account_deletion_requests (
  id UUID PRIMARY KEY,
  player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'completed'))
);
