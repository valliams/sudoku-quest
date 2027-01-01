-- The monthly board is per district instead of per country. Countries cannot be converted.
DELETE FROM monthly_region_members;
UPDATE leaderboard_profiles SET region_code = NULL;
ALTER TABLE leaderboard_profiles DROP CONSTRAINT IF EXISTS leaderboard_profiles_region_code_check;
-- NULL: stopped sharing. The row stays without a district, so nobody can hop to an easier one mid-month.
ALTER TABLE monthly_region_members ALTER COLUMN region_code DROP NOT NULL;

ALTER TABLE coupons ADD COLUMN IF NOT EXISTS trophies INTEGER NOT NULL DEFAULT 0;
-- NULL: the coupon is worth extra hints. Otherwise it is worth a voucher, which is released by hand.
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS voucher_status TEXT NULL
  CHECK (voucher_status IN ('reviewing', 'approved', 'rejected'));

-- Codes bought from any gift card platform. Encrypted: whoever reads a code can spend it.
CREATE TABLE IF NOT EXISTS vouchers (
  id BIGSERIAL PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('normal', 'premium')),
  brand TEXT NOT NULL,
  value TEXT NOT NULL,
  secret TEXT NOT NULL,
  code_hash TEXT NOT NULL UNIQUE,
  expires_on DATE NULL,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  coupon_id UUID NULL UNIQUE REFERENCES coupons(id) ON DELETE SET NULL,
  -- Once a player has seen a code it can never return to the stock.
  revealed_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_vouchers_stock ON vouchers(kind, id) WHERE coupon_id IS NULL AND revealed_at IS NULL;
