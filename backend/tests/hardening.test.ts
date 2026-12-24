import crypto from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import type { DataStore } from '../src/database/store.js';
import { PostgresStore } from '../src/database/postgresStore.js';
import { JwksIdentityTokenVerifier } from '../src/providers/auth/identityVerifier.js';
import { decodeCursor } from '../src/shared/idempotency/crypto.js';
import { InMemoryStore } from './helpers/inMemoryStore.js';
import { injectRequest } from './helpers/inProcessRequest.js';

const AD_UNIT = 'ca-app-pub-3940256099942544/5224354917';
const config = loadConfig({
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  JWT_ACCESS_SECRET: 'test-jwt-secret-key-at-least-32-chars-long',
});

const stores: [string, () => DataStore][] = [['in-memory store', () => new InMemoryStore()]];
// Set TEST_DATABASE_URL to a migrated, disposable database to run the same checks on PostgreSQL.
const databaseUrl = process.env['TEST_DATABASE_URL'];
if (databaseUrl) stores.push(['PostgreSQL', () => new PostgresStore(databaseUrl)]);

describe.each(stores)('sync and accounts on %s', (_name, createStore) => {
  let store: DataStore;
  let api: ReturnType<typeof injectRequest>;

  beforeAll(() => {
    store = createStore();
    api = injectRequest(
      createApp({
        config,
        store,
        identityVerifier: {
          verify: async (provider, token) => ({ provider, subject: token, email: null, displayName: null }),
        },
        admobKeyProvider: { getPublicKeyPem: async () => null },
      }),
    );
  });

  async function signIn(identityToken = `token-${crypto.randomUUID()}`) {
    const res = await api.post('/api/v1/auth/google/exchange', { identityToken });
    return {
      playerId: res.body['player'].id as string,
      headers: { Authorization: `Bearer ${res.body['accessToken']}` },
    };
  }

  const event = (eventType: string, payload: Record<string, unknown>) => ({
    eventId: crypto.randomUUID(),
    eventType,
    schemaVersion: 1,
    clientCreatedAt: new Date().toISOString(),
    payload,
  });

  const game = (gameId: string) =>
    event('game_completed', {
      gameId,
      puzzleId: 'easy-v1-abc',
      difficulty: 'easy',
      outcome: 'completed',
      durationSeconds: 60,
      mistakes: 0,
      hintsUsed: 0,
    });

  it('records a game once even when it arrives under two event ids', async () => {
    const { headers } = await signIn();
    const gameId = crypto.randomUUID();
    const res = await api.post('/api/v1/sync/events', { events: [game(gameId), game(gameId)] }, headers);
    expect(res.status).toBe(200);
    const stats = await api.get('/api/v1/me/statistics', headers);
    expect(stats.body['statistics'].gamesCompleted).toBe(1);
  });

  it('accepts the same event sent twice at the same time', async () => {
    const { headers } = await signIn();
    const events = [game(crypto.randomUUID())];
    const results = await Promise.all(
      [1, 2, 3].map(() => api.post('/api/v1/sync/events', { events }, headers)),
    );
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(results.map((r) => r.body['results'][0].status).sort()).toEqual(['accepted', 'duplicate', 'duplicate']);
  });

  it('creates one player for simultaneous first sign-ins', async () => {
    const token = `token-${crypto.randomUUID()}`;
    const players = await Promise.all([1, 2, 3].map(() => signIn(token)));
    expect(new Set(players.map((p) => p.playerId)).size).toBe(1);
  });

  it('rejects an impossible date without failing the rest of the batch', async () => {
    const { headers } = await signIn();
    const bad = event('free_hint_used', { entitlementDate: '2026-99-99', gameId: crypto.randomUUID() });
    const res = await api.post('/api/v1/sync/events', { events: [bad, game(crypto.randomUUID())] }, headers);
    expect(res.status).toBe(200);
    expect(res.body['results'].map((r: { status: string }) => r.status)).toEqual(['rejected', 'accepted']);
  });

  it('spends a reward credit when only the synced event arrives', async () => {
    const { playerId, headers } = await signIn();
    const nonceHash = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    await store.createAdRewardSession({
      id: crypto.randomUUID(),
      playerId,
      nonceHash,
      adUnitId: AD_UNIT,
      platform: 'ios',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      nowIso,
    });
    const { credit } = await store.verifyAdRewardAndGrantCredit({
      nonceHash,
      providerTransactionId: crypto.randomUUID(),
      providerPayloadHash: 'hash',
      expectedAdUnitId: AD_UNIT,
      nowIso,
    });
    expect(await store.countAvailableHintCredits(playerId)).toBe(1);

    const used = event('reward_hint_used', { creditId: credit!.id, gameId: crypto.randomUUID() });
    const first = await api.post('/api/v1/sync/events', { events: [used] }, headers);
    expect(first.body['results'][0].status).toBe('accepted');
    expect(await store.countAvailableHintCredits(playerId)).toBe(0);

    const retry = await api.post('/api/v1/sync/events', { events: [used] }, headers);
    expect(retry.body['results'][0].status).toBe('duplicate');
  });

  it('claims the daily hint once and deletes an account that has history', async () => {
    const { headers } = await signIn();
    const claim = () =>
      api.post(
        '/api/v1/hints/free/claim',
        {
          entitlementDate: new Date().toISOString().slice(0, 10),
          usageEventId: crypto.randomUUID(),
          gameId: crypto.randomUUID(),
        },
        headers,
      );
    expect((await claim()).status).toBe(200);
    expect((await claim()).status).toBe(409);
    await api.post('/api/v1/sync/events', { events: [game(crypto.randomUUID())] }, headers);
    expect((await api.get('/api/v1/me/history', headers)).body['games']).toHaveLength(1);
    expect((await api.delete('/api/v1/me', headers)).status).toBe(200);
    expect((await api.get('/api/v1/me', headers)).status).toBe(404);
  });
});

describe('configuration and errors', () => {
  it.each([
    'replace-with-at-least-32-byte-random-secret',
    'dev-only-insecure-secret-change-in-production-32bytes',
    'only-twenty-chars-ok',
  ])('refuses the weak secret "%s" outside development', (JWT_ACCESS_SECRET) => {
    expect(() => loadConfig({ NODE_ENV: 'production', JWT_ACCESS_SECRET })).toThrow(/JWT_ACCESS_SECRET/);
    expect(() => loadConfig({ NODE_ENV: 'staging', JWT_ACCESS_SECRET })).toThrow(/JWT_ACCESS_SECRET/);
    expect(() => loadConfig({ NODE_ENV: 'development', JWT_ACCESS_SECRET })).not.toThrow();
  });

  it('answers a malformed sign-in token with 401, not 500', async () => {
    const api = injectRequest(
      createApp({
        config,
        store: new InMemoryStore(),
        identityVerifier: new JwksIdentityTokenVerifier(config),
        admobKeyProvider: { getPublicKeyPem: async () => null },
      }),
    );
    const res = await api.post('/api/v1/auth/apple/exchange', { identityToken: 'not-a-real-token' });
    expect(res.status).toBe(401);
  });

  it('answers an oversized body with 413, not 500', async () => {
    const api = injectRequest(
      createApp({
        config,
        store: new InMemoryStore(),
        identityVerifier: new JwksIdentityTokenVerifier(config),
        admobKeyProvider: { getPublicKeyPem: async () => null },
      }),
    );
    const res = await api.post('/api/v1/auth/refresh', { refreshToken: 'x'.repeat(600_000) });
    expect(res.status).toBe(413);
  });

  it('ignores a cursor outside the safe integer range', () => {
    expect(decodeCursor(Buffer.from('1e300').toString('base64url'))).toBe(0);
  });
});
