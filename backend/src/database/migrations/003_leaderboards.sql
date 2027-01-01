-- Trophies are decided by the server when a game is recorded. Older games keep 0.
ALTER TABLE game_records ADD COLUMN IF NOT EXISTS trophies INTEGER NOT NULL DEFAULT 0 CHECK (trophies >= 0);

CREATE INDEX IF NOT EXISTS idx_game_records_trophies
  ON game_records(player_id, ended_at) INCLUDE (trophies) WHERE trophies > 0;

-- Joining is opt-in. Other players only ever see the generated nickname.
CREATE TABLE IF NOT EXISTS leaderboard_profiles (
  player_id UUID PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  nickname TEXT NOT NULL,
  joined_at TIMESTAMPTZ NOT NULL,
  left_at TIMESTAMPTZ NULL,
  -- ISO country, stored only while the player shares it. Coordinates never reach the server.
  region_code TEXT NULL CHECK (region_code ~ '^[A-Z]{2}$')
);

-- Weeks start on Monday, months on the 1st, both at 00:00 UTC.
CREATE TABLE IF NOT EXISTS leaderboard_periods (
  period_type TEXT NOT NULL CHECK (period_type IN ('weekly', 'monthly')),
  period_start DATE NOT NULL,
  finalized_at TIMESTAMPTZ NULL,
  PRIMARY KEY (period_type, period_start)
);

CREATE TABLE IF NOT EXISTS weekly_group_members (
  week_start DATE NOT NULL,
  player_id UUID NOT NULL REFERENCES leaderboard_profiles(player_id) ON DELETE CASCADE,
  group_id UUID NOT NULL,
  PRIMARY KEY (week_start, player_id)
);

CREATE INDEX IF NOT EXISTS idx_weekly_group_members_group ON weekly_group_members(week_start, group_id);

CREATE TABLE IF NOT EXISTS monthly_region_members (
  month_start DATE NOT NULL,
  player_id UUID NOT NULL REFERENCES leaderboard_profiles(player_id) ON DELETE CASCADE,
  region_code TEXT NOT NULL,
  PRIMARY KEY (month_start, player_id)
);

CREATE INDEX IF NOT EXISTS idx_monthly_region_members_region ON monthly_region_members(month_start, region_code);

CREATE TABLE IF NOT EXISTS coupons (
  id UUID PRIMARY KEY,
  player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('normal', 'premium')),
  period_type TEXT NOT NULL CHECK (period_type IN ('weekly', 'monthly')),
  period_start DATE NOT NULL,
  rank INTEGER NOT NULL CHECK (rank >= 1),
  hints INTEGER NOT NULL CHECK (hints >= 1),
  granted_at TIMESTAMPTZ NOT NULL,
  redeemed_at TIMESTAMPTZ NULL,
  UNIQUE (player_id, period_type, period_start)
);

-- Redeemed coupons become hint credits, next to the ones from rewarded ads.
ALTER TABLE hint_credits ALTER COLUMN reward_session_id DROP NOT NULL;
ALTER TABLE hint_credits ADD COLUMN IF NOT EXISTS coupon_id UUID NULL REFERENCES coupons(id) ON DELETE CASCADE;
ALTER TABLE hint_credits DROP CONSTRAINT IF EXISTS hint_credits_source_check;
ALTER TABLE hint_credits ADD CONSTRAINT hint_credits_source_check CHECK (
  (source = 'rewarded_ad' AND reward_session_id IS NOT NULL) OR (source = 'coupon' AND coupon_id IS NOT NULL)
);
