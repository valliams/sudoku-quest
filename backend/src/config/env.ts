import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  TRUST_PROXY: z.coerce.number().int().min(0).default(1),
  CORS_ORIGINS: z.string().default('http://localhost:8081'),
  DATABASE_URL: z.string().min(1).default('postgresql://sudoku:sudoku_dev_password@localhost:5432/sudoku_quest'),

  JWT_ISSUER: z.string().default('https://api.sudokuquest.example'),
  JWT_AUDIENCE: z.string().default('sudoku-quest-mobile'),
  JWT_ACCESS_SECRET: z.string().min(16).default('dev-only-insecure-secret-change-in-production-32bytes'),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),

  ENTITLEMENT_POLICY: z.literal('UTC').default('UTC'),
  HINT_CACHE_TTL_SECONDS: z.coerce.number().int().min(60).default(14400),

  GOOGLE_CLIENT_IDS: z.string().default(''),
  GOOGLE_JWKS_URL: z.string().url().default('https://www.googleapis.com/oauth2/v3/certs'),

  APPLE_BUNDLE_ID: z.string().default('com.sudokuquest.app'),
  APPLE_JWKS_URL: z.string().url().default('https://appleid.apple.com/auth/keys'),

  ADMOB_VERIFIER_KEYS_URL: z.string().url().default('https://gstatic.com/admob/reward/verifier-keys.json'),
  ADMOB_ALLOWED_AD_UNIT_IDS: z
    .string()
    .default('ca-app-pub-3940256099942544/5224354917,ca-app-pub-3940256099942544/1712485313'),
  ADMOB_ALLOWED_APP_IDS: z.string().default(''),
  ADMOB_EXPECTED_REWARD_ITEM: z.string().min(1).default('hint'),
  ADMOB_EXPECTED_REWARD_AMOUNT: z.coerce.number().int().positive().default(1),
  ADMOB_REWARD_SESSION_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(300),
  ADMOB_SSV_MAX_CLOCK_SKEW_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
  ADMOB_SSV_KEYS_CACHE_TTL_SECONDS: z.coerce.number().int().min(60).default(86400),

  VOUCHER_ENCRYPTION_KEY: z
    .string()
    .regex(/^([0-9a-fA-F]{64})?$/, 'must be 64 hex characters (openssl rand -hex 32)')
    .default(''),

  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  RATE_LIMIT_MAX_GENERAL: z.coerce.number().int().positive().default(120),
  RATE_LIMIT_MAX_AUTH: z.coerce.number().int().positive().default(20),
  RATE_LIMIT_MAX_REWARD_SESSIONS: z.coerce.number().int().positive().default(10),
  RATE_LIMIT_MAX_SYNC: z.coerce.number().int().positive().default(60),
});

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'staging' | 'production';
  port: number;
  trustProxy: number;
  corsOrigins: string[];
  databaseUrl: string;
  jwt: {
    issuer: string;
    audience: string;
    accessSecret: string;
    accessTtlSeconds: number;
    refreshTtlDays: number;
  };
  entitlementPolicy: 'UTC';
  hintCacheTtlSeconds: number;
  google: {
    clientIds: string[];
    jwksUrl: string;
  };
  apple: {
    bundleId: string;
    jwksUrl: string;
  };
  admob: {
    verifierKeysUrl: string;
    allowedAdUnitIds: string[];
    allowedAppIds: string[];
    expectedRewardItem: string;
    expectedRewardAmount: number;
    rewardSessionTtlSeconds: number;
    ssvMaxClockSkewSeconds: number;
    keysCacheTtlSeconds: number;
  };
  /** Null: no vouchers can be imported or shown, and coupons are worth hints. */
  voucherKey: string | null;
  logLevel: string;
  rateLimits: {
    windowMs: number;
    general: number;
    auth: number;
    rewardSessions: number;
    sync: number;
  };
}

function splitCsv(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.parse(env);

  // The defaults and the .env.example placeholder are public, so they would let anyone sign tokens.
  const secret = parsed.JWT_ACCESS_SECRET;
  if (
    (parsed.NODE_ENV === 'production' || parsed.NODE_ENV === 'staging') &&
    (secret.length < 32 || secret.includes('dev-only') || secret.startsWith('replace-with'))
  ) {
    throw new Error(
      `JWT_ACCESS_SECRET must be a random secret of at least 32 characters in ${parsed.NODE_ENV}. Generate one with: openssl rand -hex 32`,
    );
  }

  return {
    nodeEnv: parsed.NODE_ENV,
    port: parsed.PORT,
    trustProxy: parsed.TRUST_PROXY,
    corsOrigins: splitCsv(parsed.CORS_ORIGINS),
    databaseUrl: parsed.DATABASE_URL,
    jwt: {
      issuer: parsed.JWT_ISSUER,
      audience: parsed.JWT_AUDIENCE,
      accessSecret: parsed.JWT_ACCESS_SECRET,
      accessTtlSeconds: parsed.JWT_ACCESS_TTL_SECONDS,
      refreshTtlDays: parsed.JWT_REFRESH_TTL_DAYS,
    },
    entitlementPolicy: parsed.ENTITLEMENT_POLICY,
    hintCacheTtlSeconds: parsed.HINT_CACHE_TTL_SECONDS,
    google: {
      clientIds: splitCsv(parsed.GOOGLE_CLIENT_IDS),
      jwksUrl: parsed.GOOGLE_JWKS_URL,
    },
    apple: {
      bundleId: parsed.APPLE_BUNDLE_ID,
      jwksUrl: parsed.APPLE_JWKS_URL,
    },
    admob: {
      verifierKeysUrl: parsed.ADMOB_VERIFIER_KEYS_URL,
      allowedAdUnitIds: splitCsv(parsed.ADMOB_ALLOWED_AD_UNIT_IDS),
      allowedAppIds: splitCsv(parsed.ADMOB_ALLOWED_APP_IDS),
      expectedRewardItem: parsed.ADMOB_EXPECTED_REWARD_ITEM,
      expectedRewardAmount: parsed.ADMOB_EXPECTED_REWARD_AMOUNT,
      rewardSessionTtlSeconds: parsed.ADMOB_REWARD_SESSION_TTL_SECONDS,
      ssvMaxClockSkewSeconds: parsed.ADMOB_SSV_MAX_CLOCK_SKEW_SECONDS,
      keysCacheTtlSeconds: parsed.ADMOB_SSV_KEYS_CACHE_TTL_SECONDS,
    },
    voucherKey: parsed.VOUCHER_ENCRYPTION_KEY || null,
    logLevel: parsed.LOG_LEVEL,
    rateLimits: {
      windowMs: parsed.RATE_LIMIT_WINDOW_MS,
      general: parsed.RATE_LIMIT_MAX_GENERAL,
      auth: parsed.RATE_LIMIT_MAX_AUTH,
      rewardSessions: parsed.RATE_LIMIT_MAX_REWARD_SESSIONS,
      sync: parsed.RATE_LIMIT_MAX_SYNC,
    },
  };
}
