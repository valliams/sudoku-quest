# Sudoku Quest — Database Schema
**Version 2.0 | SQLite local + PostgreSQL cloud**

## 1. Design rules
- SQLite is authoritative for active local gameplay; PostgreSQL stores account-linked cloud data.
- Use UUIDs for IDs and UTC timestamps for event metadata.
- Every syncable event has a stable `event_id` generated on device and unique on server.
- Do not sync mutable totals as the sole source of truth; store events/ledger entries and derive aggregates.
- Store no provider passwords. Store provider subject IDs and minimal profile fields.
- Store ad reward transactions as immutable ledger records with unique provider transaction IDs.

## 2. Mobile SQLite schema (conceptual)
```sql
CREATE TABLE local_player (
  id TEXT PRIMARY KEY,                 -- local guest UUID
  cloud_player_id TEXT NULL,
  account_status TEXT NOT NULL DEFAULT 'guest',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE active_games (
  id TEXT PRIMARY KEY,
  puzzle_id TEXT NOT NULL,
  difficulty TEXT NOT NULL CHECK (difficulty IN ('easy','medium','hard','expert','master')),
  puzzle_json TEXT NOT NULL,
  solution_json TEXT NOT NULL,
  board_json TEXT NOT NULL,
  notes_json TEXT NOT NULL,
  mistakes INTEGER NOT NULL DEFAULT 0,
  lives_remaining INTEGER NOT NULL DEFAULT 3,
  hints_used INTEGER NOT NULL DEFAULT 0,
  elapsed_seconds INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('active','paused','completed','failed','abandoned')),
  generator_version TEXT NOT NULL,
  seed TEXT NOT NULL,
  started_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE game_events (
  id TEXT PRIMARY KEY,
  game_id TEXT NOT NULL REFERENCES active_games(id),
  event_type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  sync_state TEXT NOT NULL DEFAULT 'pending'
);

CREATE TABLE completed_games (
  id TEXT PRIMARY KEY,
  puzzle_id TEXT NOT NULL,
  difficulty TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('completed','failed','abandoned')),
  duration_seconds INTEGER NOT NULL,
  mistakes INTEGER NOT NULL,
  hints_used INTEGER NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT NOT NULL,
  result_event_id TEXT NOT NULL UNIQUE
);

CREATE TABLE hint_entitlement_cache (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  entitlement_date TEXT NOT NULL,
  free_hint_available INTEGER NOT NULL,
  server_time TEXT NOT NULL,
  next_reset_at TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  cache_expires_at TEXT NOT NULL,
  signature_or_integrity_token TEXT NULL
);

CREATE TABLE hint_usage_events (
  id TEXT PRIMARY KEY,                  -- event ID
  game_id TEXT NOT NULL,
  hint_source TEXT NOT NULL CHECK (hint_source IN ('daily_free','rewarded')),
  entitlement_date TEXT NULL,
  reward_credit_id TEXT NULL,
  consumed_at TEXT NOT NULL,
  sync_state TEXT NOT NULL DEFAULT 'pending'
);

CREATE TABLE sync_outbox (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT NULL,
  acknowledged_at TEXT NULL,
  last_error TEXT NULL
);

CREATE TABLE sync_metadata (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
```
SQLite JSON columns may be normalized into relational child tables if query performance or migrations justify it. Keep active game writes transactional.

## 3. PostgreSQL cloud schema
The following is a logical schema; use migrations and foreign keys in implementation.

### players
- `id UUID PRIMARY KEY`
- `created_at TIMESTAMPTZ NOT NULL`
- `updated_at TIMESTAMPTZ NOT NULL`
- `status TEXT NOT NULL` (`active`, `deletion_pending`, `deleted`)
- `timezone TEXT NULL` (optional preference; entitlement policy is still server-controlled)
- `profile_json JSONB NOT NULL DEFAULT '{}'`

### auth_identities
- `id UUID PRIMARY KEY`
- `player_id UUID NOT NULL REFERENCES players(id)`
- `provider TEXT NOT NULL` (`google`, `apple`)
- `provider_subject TEXT NOT NULL`
- `email TEXT NULL`
- `created_at TIMESTAMPTZ NOT NULL`
- `UNIQUE(provider, provider_subject)`
- `UNIQUE(player_id, provider)` (one identity per provider per player unless product explicitly supports multiple)

### refresh_sessions
- `id UUID PRIMARY KEY`
- `player_id UUID NOT NULL REFERENCES players(id)`
- `refresh_token_hash TEXT NOT NULL`
- `device_label TEXT NULL`
- `created_at`, `expires_at`, `revoked_at` TIMESTAMPTZ
- rotate refresh tokens; store hashes only.

### sync_events
- `event_id UUID PRIMARY KEY`
- `player_id UUID NOT NULL REFERENCES players(id)`
- `event_type TEXT NOT NULL`
- `schema_version INTEGER NOT NULL`
- `payload JSONB NOT NULL`
- `client_created_at TIMESTAMPTZ NOT NULL`
- `received_at TIMESTAMPTZ NOT NULL DEFAULT now()`
- `processing_status TEXT NOT NULL`
- `rejection_code TEXT NULL`

### game_records
- `id UUID PRIMARY KEY`
- `player_id UUID NOT NULL REFERENCES players(id)`
- `source_event_id UUID NOT NULL UNIQUE REFERENCES sync_events(event_id)`
- `puzzle_id TEXT NOT NULL`
- `difficulty TEXT NOT NULL`
- `outcome TEXT NOT NULL`
- `duration_seconds INTEGER NOT NULL`
- `mistakes INTEGER NOT NULL`
- `hints_used INTEGER NOT NULL`
- `started_at TIMESTAMPTZ NOT NULL`
- `ended_at TIMESTAMPTZ NOT NULL`
- `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`

### progression_ledger
- `id UUID PRIMARY KEY`
- `player_id UUID NOT NULL REFERENCES players(id)`
- `source_event_id UUID NULL UNIQUE REFERENCES sync_events(event_id)`
- `entry_type TEXT NOT NULL` (`xp_earned`, `achievement_unlocked`, `streak_update`, `cosmetic_unlocked`)
- `reference_id TEXT NULL`
- `amount INTEGER NULL`
- `metadata JSONB NOT NULL DEFAULT '{}'`
- `created_at TIMESTAMPTZ NOT NULL`
- Ledger rows are immutable; corrections use compensating entries.

### daily_hint_entitlements
- `id UUID PRIMARY KEY`
- `player_id UUID NOT NULL REFERENCES players(id)`
- `entitlement_date DATE NOT NULL`
- `free_hint_claimed_at TIMESTAMPTZ NULL`
- `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`
- `UNIQUE(player_id, entitlement_date)`
- Claim must be transactional; a unique row and conditional update enforce one free hint/day.

### ad_reward_sessions
- `id UUID PRIMARY KEY`
- `player_id UUID NOT NULL REFERENCES players(id)`
- `nonce_hash TEXT NOT NULL UNIQUE`
- `ad_provider TEXT NOT NULL DEFAULT 'admob'`
- `ad_unit_id TEXT NOT NULL`
- `status TEXT NOT NULL` (`pending`, `verified`, `expired`, `rejected`)
- `created_at TIMESTAMPTZ NOT NULL`
- `expires_at TIMESTAMPTZ NOT NULL`
- `verified_at TIMESTAMPTZ NULL`
- `provider_transaction_id TEXT NULL UNIQUE`
- `provider_payload_hash TEXT NULL`
- `rejection_reason TEXT NULL`

### hint_credits
- `id UUID PRIMARY KEY`
- `player_id UUID NOT NULL REFERENCES players(id)`
- `source TEXT NOT NULL CHECK (source IN ('rewarded_ad'))`
- `reward_session_id UUID NOT NULL UNIQUE REFERENCES ad_reward_sessions(id)`
- `granted_at TIMESTAMPTZ NOT NULL`
- `consumed_at TIMESTAMPTZ NULL`
- `consumed_by_event_id UUID NULL UNIQUE`
- Each verified reward creates exactly one credit.

### hint_usage
- `id UUID PRIMARY KEY`
- `player_id UUID NOT NULL REFERENCES players(id)`
- `event_id UUID NOT NULL UNIQUE`
- `game_id UUID NOT NULL`
- `source TEXT NOT NULL CHECK (source IN ('daily_free','rewarded'))`
- `entitlement_date DATE NULL`
- `hint_credit_id UUID NULL REFERENCES hint_credits(id)`
- `used_at TIMESTAMPTZ NOT NULL`
- Enforce one daily-free usage per player/date with a partial unique index:
```sql
CREATE UNIQUE INDEX one_free_hint_per_player_day
ON hint_usage(player_id, entitlement_date)
WHERE source = 'daily_free';
```

### sync_cursors
- `player_id UUID PRIMARY KEY REFERENCES players(id)`
- `cursor BIGINT NOT NULL DEFAULT 0`
- `updated_at TIMESTAMPTZ NOT NULL`

### account_deletion_requests
- `id UUID PRIMARY KEY`
- `player_id UUID NOT NULL REFERENCES players(id)`
- `requested_at TIMESTAMPTZ NOT NULL`
- `completed_at TIMESTAMPTZ NULL`
- `status TEXT NOT NULL`

## 4. Important indexes and constraints
- `auth_identities(provider, provider_subject)` unique.
- `sync_events(event_id)` primary key ensures idempotency.
- `game_records(source_event_id)` unique.
- `daily_hint_entitlements(player_id, entitlement_date)` unique.
- `ad_reward_sessions(provider_transaction_id)` unique when not null.
- `hint_credits(reward_session_id)` unique.
- `hint_usage(event_id)` unique and partial unique free-hint/day index.
- Add player/time indexes for history and analytics.
- All balance changes and reward consumption occur in transactions with row locks or equivalent concurrency controls.

## 5. Entitlement and time policy
Choose one canonical entitlement timezone before launch. Recommended simplest policy: UTC calendar day, with `entitlementDate` and `nextResetAt` returned by server. If product chooses player-local day, persist a validated IANA timezone on player profile and define how travel/timezone changes are handled. Never trust device wall-clock alone.

## 6. Retention and privacy
Define retention for raw sync events, reward callback payload hashes, security logs, and deleted accounts. Do not retain full ad callback query strings longer than operationally required. Encrypt backups and restrict database access.

## Leaderboards (migration `003_leaderboards.sql`)
- `game_records.trophies` — decided by the server when the game is recorded.
- `leaderboard_profiles` — generated nickname, membership, and the district while it is shared.
- `leaderboard_periods` — opened weeks and months, and when their winners were fixed.
- `weekly_group_members`, `monthly_region_members` — who competes on which board.
- `coupons` — at most one per player and period. Redeeming adds rows to `hint_credits` with `source = 'coupon'`.
- `vouchers` (migration `004_districts_and_vouchers.sql`) — gift voucher codes, encrypted, and the coupon each one is reserved for.
