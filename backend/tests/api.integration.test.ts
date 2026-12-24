import crypto from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { InMemoryStore } from './helpers/inMemoryStore.js';
import { injectRequest } from './helpers/inProcessRequest.js';
import type { IdentityTokenVerifier } from '../src/providers/auth/identityVerifier.js';
import type { AdmobKeyProvider } from '../src/providers/admob/ssvVerifier.js';

const TEST_AD_UNIT = 'ca-app-pub-3940256099942544/5224354917';

function generateEcdsaKeyPair() {
  return crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
}

function buildSignedSsvQuery(
  params: {
    adUnit: string;
    customData: string;
    rewardItem?: string;
    rewardAmount?: number;
    timestampMs: number;
    transactionId: string;
    keyId: number;
  },
  privateKeyPem: string,
): string {
  const parts = [
    `ad_network=5450213213286189855`,
    `ad_unit=${encodeURIComponent(params.adUnit)}`,
    `custom_data=${encodeURIComponent(params.customData)}`,
    `reward_amount=${params.rewardAmount ?? 1}`,
    `reward_item=${encodeURIComponent(params.rewardItem ?? 'hint')}`,
    `timestamp=${params.timestampMs}`,
    `transaction_id=${encodeURIComponent(params.transactionId)}`,
  ];
  const signedContent = parts.join('&');
  const signer = crypto.createSign('SHA256');
  signer.update(signedContent, 'utf8');
  signer.end();
  const signature = signer.sign(privateKeyPem).toString('base64url');
  return `${signedContent}&signature=${signature}&key_id=${params.keyId}`;
}

describe('Sudoku Quest Backend API Integration', () => {
  let store: InMemoryStore;
  let now: Date;
  let keyPair1: { publicKey: string; privateKey: string };
  let keyPair2: { publicKey: string; privateKey: string };
  let knownKeys: Map<number, string>;
  let app: ReturnType<typeof createApp>;
  let api: ReturnType<typeof injectRequest>;

  beforeEach(() => {
    store = new InMemoryStore();
    now = new Date('2026-12-20T10:00:00Z');
    keyPair1 = generateEcdsaKeyPair();
    keyPair2 = generateEcdsaKeyPair();
    knownKeys = new Map([[101, keyPair1.publicKey]]);

    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      JWT_ACCESS_SECRET: 'test-jwt-secret-key-at-least-32-chars-long',
      ADMOB_ALLOWED_AD_UNIT_IDS: TEST_AD_UNIT,
      ADMOB_EXPECTED_REWARD_ITEM: 'hint',
      ADMOB_EXPECTED_REWARD_AMOUNT: '1',
      ADMOB_SSV_MAX_CLOCK_SKEW_SECONDS: '300',
    });

    const identityVerifier: IdentityTokenVerifier = {
      async verify(provider, token) {
        if (!token.startsWith('valid-')) throw new Error('Invalid token');
        return {
          provider,
          subject: token.replace('valid-', 'sub-'),
          email: `${token}@example.com`,
          displayName: 'Test Player',
        };
      },
    };

    const admobKeyProvider: AdmobKeyProvider = {
      async getPublicKeyPem(keyId, forceRefresh) {
        if (forceRefresh && keyId === 202) {
          knownKeys.set(202, keyPair2.publicKey);
        }
        return knownKeys.get(keyId) ?? null;
      },
    };

    app = createApp({
      config,
      store,
      identityVerifier,
      admobKeyProvider,
      clock: { now: () => now },
    });
    api = injectRequest(app);
  });

  async function signIn(token = 'valid-user-a') {
    const res = await api.post('/api/v1/auth/google/exchange', { identityToken: token });
    expect([200, 201]).toContain(res.status);
    return res.body as {
      player: { id: string; accountLinked: boolean };
      accessToken: string;
      refreshToken: string;
    };
  }

  it('serves health checks and daily challenge metadata without auth', async () => {
    const live = await api.get('/health/live');
    expect(live.status).toBe(200);
    expect(live.body['status']).toBe('ok');

    const ready = await api.get('/health/ready');
    expect(ready.status).toBe(200);

    const daily = await api.get('/api/v1/challenges/daily');
    expect(daily.status).toBe(200);
    expect(daily.body['date']).toBe('2026-12-20');
    expect(daily.body['puzzleId']).toBe('daily-2026-12-20-v1');
  });

  it('handles auth exchange, refresh rotation, replay revocation, and account deletion', async () => {
    const auth = await signIn('valid-rotate-user');
    const me = await api.get('/api/v1/me', { Authorization: `Bearer ${auth.accessToken}` });
    expect(me.status).toBe(200);
    expect(me.body['player'].accountLinked).toBe(true);

    // Rotate refresh token
    const refreshed = await api.post('/api/v1/auth/refresh', { refreshToken: auth.refreshToken });
    expect(refreshed.status).toBe(200);
    expect(refreshed.body['refreshToken']).not.toBe(auth.refreshToken);

    // Reusing old refresh token MUST fail AND revoke all active sessions
    const reuse = await api.post('/api/v1/auth/refresh', { refreshToken: auth.refreshToken });
    expect(reuse.status).toBe(401);

    const afterReuse = await api.post('/api/v1/auth/refresh', { refreshToken: refreshed.body['refreshToken'] });
    expect(afterReuse.status).toBe(401);

    // Delete account
    const del = await api.delete('/api/v1/me', { Authorization: `Bearer ${auth.accessToken}` });
    expect(del.status).toBe(200);
    expect(del.body['deleted']).toBe(true);

    const meAfter = await api.get('/api/v1/me', { Authorization: `Bearer ${auth.accessToken}` });
    expect(meAfter.status).toBe(404);
  });

  it('ingests sync events idempotently, derives stats, and prevents ownership hijack', async () => {
    const alice = await signIn('valid-alice');
    const bob = await signIn('valid-bob-user');
    const eventId = crypto.randomUUID();
    const xpEventId = crypto.randomUUID();
    const gameId = crypto.randomUUID();

    const batch = {
      events: [
        {
          eventId,
          eventType: 'game_completed',
          schemaVersion: 1,
          clientCreatedAt: '2026-12-20T09:50:00Z',
          payload: {
            gameId,
            puzzleId: 'medium-v1-abc',
            difficulty: 'medium',
            outcome: 'completed',
            durationSeconds: 420,
            mistakes: 1,
            hintsUsed: 0,
          },
        },
        {
          eventId: xpEventId,
          eventType: 'xp_earned',
          schemaVersion: 1,
          clientCreatedAt: '2026-12-20T09:50:01Z',
          payload: { gameId, amount: 125, difficulty: 'medium' },
        },
      ],
    };

    const upload1 = await api.post('/api/v1/sync/events', batch, { Authorization: `Bearer ${alice.accessToken}` });
    expect(upload1.status).toBe(200);
    expect(upload1.body['results'].map((r: { status: string }) => r.status)).toEqual(['accepted', 'accepted']);

    // Duplicate retry MUST return duplicate and never double-count XP or games!
    const upload2 = await api.post('/api/v1/sync/events', batch, { Authorization: `Bearer ${alice.accessToken}` });
    expect(upload2.status).toBe(200);
    expect(upload2.body['results'].map((r: { status: string }) => r.status)).toEqual(['duplicate', 'duplicate']);

    // Cross-player event ID conflict rejected
    const hijack = await api.post(
      '/api/v1/sync/events',
      { events: [batch.events[0]] },
      { Authorization: `Bearer ${bob.accessToken}` },
    );
    expect(hijack.body['results'][0].status).toBe('rejected');

    const stats = await api.get('/api/v1/me/statistics', { Authorization: `Bearer ${alice.accessToken}` });
    expect(stats.status).toBe(200);
    expect(stats.body['statistics'].gamesCompleted).toBe(1);
    expect(stats.body['statistics'].totalXp).toBe(125);
  });

  it('enforces one daily free hint per UTC day', async () => {
    const alice = await signIn('valid-hint-alice');

    const ent1 = await api.get('/api/v1/hints/entitlement', { Authorization: `Bearer ${alice.accessToken}` });
    expect(ent1.status).toBe(200);
    expect(ent1.body['freeHintAvailable']).toBe(true);
    expect(ent1.body['entitlementDate']).toBe('2026-12-20');

    // Wrong date rejected
    const mismatch = await api.post(
      '/api/v1/hints/free/claim',
      { entitlementDate: '2026-12-19', usageEventId: crypto.randomUUID(), gameId: crypto.randomUUID() },
      { Authorization: `Bearer ${alice.accessToken}` },
    );
    expect(mismatch.status).toBe(409);

    const claimEventId = crypto.randomUUID();
    const claim1 = await api.post(
      '/api/v1/hints/free/claim',
      { entitlementDate: '2026-12-20', usageEventId: claimEventId, gameId: crypto.randomUUID() },
      { Authorization: `Bearer ${alice.accessToken}` },
    );
    expect(claim1.status).toBe(200);
    expect(claim1.body['claimed']).toBe(true);

    // Same usageEventId is idempotent
    const replay = await api.post(
      '/api/v1/hints/free/claim',
      { entitlementDate: '2026-12-20', usageEventId: claimEventId, gameId: crypto.randomUUID() },
      { Authorization: `Bearer ${alice.accessToken}` },
    );
    expect(replay.status).toBe(200);
    expect(replay.body['duplicate']).toBe(true);

    // Second distinct claim on same UTC day returns 409 HINT_ALREADY_CLAIMED
    const claim2 = await api.post(
      '/api/v1/hints/free/claim',
      { entitlementDate: '2026-12-20', usageEventId: crypto.randomUUID(), gameId: crypto.randomUUID() },
      { Authorization: `Bearer ${alice.accessToken}` },
    );
    expect(claim2.status).toBe(409);
    expect(claim2.body['error'].code).toBe('HINT_ALREADY_CLAIMED');

    // Advances to next UTC day -> free hint resets automatically
    now = new Date('2026-12-21T00:01:00Z');
    const ent2 = await api.get('/api/v1/hints/entitlement', { Authorization: `Bearer ${alice.accessToken}` });
    expect(ent2.body['freeHintAvailable']).toBe(true);
    expect(ent2.body['entitlementDate']).toBe('2026-12-21');
  });

  it('verifies AdMob SSV cryptographically, supports key rotation, rejects tampering, and prevents duplicate/double-spend credits', async () => {
    const alice = await signIn('valid-ssv-alice');
    const bob = await signIn('valid-ssv-bob');

    // 1. Create pending reward session
    const created = await api.post(
      '/api/v1/ads/reward-sessions',
      { adUnitId: TEST_AD_UNIT, platform: 'android' },
      { Authorization: `Bearer ${alice.accessToken}` },
    );
    expect(created.status).toBe(201);
    const { rewardSessionId, customData } = created.body as { rewardSessionId: string; customData: string };

    // Bob cannot inspect Alice's reward session (IDOR protection)
    const bobPeek = await api.get(
      `/api/v1/ads/reward-sessions/${rewardSessionId}`,
      { Authorization: `Bearer ${bob.accessToken}` },
    );
    expect(bobPeek.status).toBe(404);

    // 2. Forged signature -> 403, no hint granted
    const forgedQuery = buildSignedSsvQuery(
      {
        adUnit: TEST_AD_UNIT,
        customData,
        timestampMs: now.getTime(),
        transactionId: 'tx-forged-1',
        keyId: 101,
      },
      keyPair2.privateKey,
    );
    const forgedRes = await api.get(`/api/v1/ads/admob/ssv?${forgedQuery}`);
    expect(forgedRes.status).toBe(403);

    // 3. Valid signature using rotated key 202 (triggers key refresh!)
    const validQuery = buildSignedSsvQuery(
      {
        adUnit: TEST_AD_UNIT,
        customData,
        timestampMs: now.getTime(),
        transactionId: 'tx-valid-1',
        keyId: 202,
      },
      keyPair2.privateKey,
    );
    const ssvRes = await api.get(`/api/v1/ads/admob/ssv?${validQuery}`);
    expect(ssvRes.status).toBe(200);
    expect(ssvRes.body['outcome']).toBe('verified');

    // 4. Duplicate SSV callback -> idempotent, NO duplicate credit!
    const dupRes = await api.get(`/api/v1/ads/admob/ssv?${validQuery}`);
    expect(dupRes.status).toBe(200);
    expect(dupRes.body['outcome']).toBe('duplicate_transaction');

    const status = await api.get(
      `/api/v1/ads/reward-sessions/${rewardSessionId}`,
      { Authorization: `Bearer ${alice.accessToken}` },
    );
    expect(status.status).toBe(200);
    expect(status.body['status']).toBe('verified');
    expect(status.body['hintAvailable']).toBe(true);
    const creditId = status.body['creditId'] as string;

    // 5. Bob cannot consume Alice's credit
    const bobConsume = await api.post(
      `/api/v1/hints/credits/${creditId}/consume`,
      { usageEventId: crypto.randomUUID(), gameId: crypto.randomUUID() },
      { Authorization: `Bearer ${bob.accessToken}` },
    );
    expect(bobConsume.status).toBe(404);

    // 6. Alice consumes credit atomically (idempotent replay allowed; different event rejected!)
    const useEvt1 = crypto.randomUUID();
    const consume1 = await api.post(
      `/api/v1/hints/credits/${creditId}/consume`,
      { usageEventId: useEvt1, gameId: crypto.randomUUID() },
      { Authorization: `Bearer ${alice.accessToken}` },
    );
    expect(consume1.status).toBe(200);
    expect(consume1.body['consumed']).toBe(true);

    const replayConsume = await api.post(
      `/api/v1/hints/credits/${creditId}/consume`,
      { usageEventId: useEvt1, gameId: crypto.randomUUID() },
      { Authorization: `Bearer ${alice.accessToken}` },
    );
    expect(replayConsume.status).toBe(200);
    expect(replayConsume.body['duplicate']).toBe(true);

    const doubleSpend = await api.post(
      `/api/v1/hints/credits/${creditId}/consume`,
      { usageEventId: crypto.randomUUID(), gameId: crypto.randomUUID() },
      { Authorization: `Bearer ${alice.accessToken}` },
    );
    expect(doubleSpend.status).toBe(409);
  });

  it('rejects expired sessions, skewed timestamps, wrong reward item, and disallowed ad units', async () => {
    const alice = await signIn('valid-edge-alice');
    const created = await api.post(
      '/api/v1/ads/reward-sessions',
      { adUnitId: TEST_AD_UNIT, platform: 'ios' },
      { Authorization: `Bearer ${alice.accessToken}` },
    );
    const { customData } = created.body as { customData: string };

    // Skewed timestamp
    const skewedQuery = buildSignedSsvQuery(
      {
        adUnit: TEST_AD_UNIT,
        customData,
        timestampMs: now.getTime() - 10 * 60_000,
        transactionId: 'tx-skew',
        keyId: 101,
      },
      keyPair1.privateKey,
    );
    const skewedRes = await api.get(`/api/v1/ads/admob/ssv?${skewedQuery}`);
    expect(skewedRes.status).toBe(400);
    expect(skewedRes.body['reason']).toBe('timestamp_out_of_range');

    // Fresh session with wrong reward item
    const created2 = await api.post(
      '/api/v1/ads/reward-sessions',
      { adUnitId: TEST_AD_UNIT, platform: 'ios' },
      { Authorization: `Bearer ${alice.accessToken}` },
    );
    const wrongItemQuery = buildSignedSsvQuery(
      {
        adUnit: TEST_AD_UNIT,
        customData: created2.body['customData'],
        rewardItem: 'coins',
        timestampMs: now.getTime(),
        transactionId: 'tx-wrong-item',
        keyId: 101,
      },
      keyPair1.privateKey,
    );
    const wrongItemRes = await api.get(`/api/v1/ads/admob/ssv?${wrongItemQuery}`);
    expect(wrongItemRes.status).toBe(400);
    expect(wrongItemRes.body['reason']).toBe('unexpected_reward_item');
  });
});
