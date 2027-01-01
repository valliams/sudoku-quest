/// <reference types="node" />
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../backend/src/app';
import { loadConfig } from '../../backend/src/config/env';
import { PostgresStore } from '../../backend/src/database/postgresStore';
import { LeaderboardStore } from '../../backend/src/modules/leaderboard/leaderboardStore';
import { createEmbeddedPool } from '../../backend/tests/helpers/embeddedPostgres';
import { runMigrations, serializeDatabase } from '../src/data/sqlite/database';
import {
  GameRepository,
  HintRepository,
  PlayerRepository,
  SettingsRepository,
  SyncRepository,
} from '../src/data/repositories';
import type { Digit } from '../src/domain/sudoku';
import { UnavailableRewardedAdAdapter } from '../src/services/ads/rewardedAdAdapter';
import { ApiClient, type SecureTokenStore } from '../src/services/api/apiClient';
import { EntitlementService } from '../src/services/entitlement/entitlementService';
import { SyncService } from '../src/services/sync/syncService';
import { createNodeSqliteAdapter } from './helpers/nodeSqlite';

/** The real app store and local database against the real backend, over HTTP. */

vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));

const backends: [string, () => Promise<PostgresStore>][] = [
  ['embedded PostgreSQL', async () => new PostgresStore(await createEmbeddedPool())],
];
const databaseUrl = process.env['TEST_DATABASE_URL'];
if (databaseUrl) backends.push(['PostgreSQL server', async () => new PostgresStore(databaseUrl)]);

describe.each(backends)('App and backend together (%s)', (_name, createStore) => {
  let server: http.Server;
  let baseUrl: string;
  let user: number = Date.now();
  let online = true;
  let leaderboard: LeaderboardStore;

  beforeAll(async () => {
    const store = await createStore();
    leaderboard = new LeaderboardStore(store.pool);
    // A shared test database may hold weeks that an earlier run has already closed.
    await store.pool.query('TRUNCATE leaderboard_periods, weekly_group_members');
    const app = createApp({
      config: loadConfig({
        NODE_ENV: 'test',
        LOG_LEVEL: 'silent',
        JWT_ACCESS_SECRET: 'test-jwt-secret-key-at-least-32-chars-long',
        VOUCHER_ENCRYPTION_KEY: 'ab'.repeat(32),
      }),
      store,
      leaderboard,
      identityVerifier: {
        verify: async (provider, token) => ({ provider, subject: token, email: null, displayName: 'Ada' }),
      },
      admobKeyProvider: { getPublicKeyPem: async () => null },
    });
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  });
  afterAll(() => {
    server.close();
  });
  beforeEach(() => {
    user++;
    online = true;
  });

  async function launchDevice() {
    const raw = createNodeSqliteAdapter();
    await runMigrations(raw);
    const db = serializeDatabase(raw);
    let tokens: Awaited<ReturnType<SecureTokenStore['getTokens']>> = null;
    const tokenStore: SecureTokenStore = {
      getTokens: async () => tokens,
      saveTokens: async ({ accessToken, refreshToken }) => void (tokens = { accessToken, refreshToken }),
      clearTokens: async () => void (tokens = null),
    };
    const apiClient = new ApiClient({
      baseUrl,
      tokenStore,
      fetchImpl: (input, init) => (online ? fetch(input, init) : Promise.reject(new TypeError('offline'))),
    });
    const isAuthenticated = async () => tokens !== null;
    const syncRepo = new SyncRepository(db);
    const container = {
      gameRepo: new GameRepository(db),
      syncRepo,
      playerRepo: new PlayerRepository(db),
      settingsRepo: new SettingsRepository(db),
      tokenStore,
      apiClient,
      syncService: new SyncService(syncRepo, apiClient, isAuthenticated),
      entitlementService: new EntitlementService(
        new HintRepository(db),
        apiClient,
        new UnavailableRewardedAdAdapter(),
        isAuthenticated,
      ),
    };
    // Modules are reloaded per device, each with its own container.
    vi.resetModules();
    vi.doMock('../src/app/container', () => ({ getAppContainer: async () => container }));
    const { useGameStore } = await import('../src/state/gameStore');
    const { useLeaderboardStore } = await import('../src/state/leaderboardStore');
    await useGameStore.getState().bootstrap();
    const get = useGameStore.getState;

    return {
      get,
      tokenStore,
      board: useLeaderboardStore.getState,
      solved: () => get().statistics.gamesCompleted,
      signIn: (name: string) => get().signIn({ provider: 'google', identityToken: `${name}-${user}` }),
      sync: () => get().triggerSync(true),
      win: async () => {
        await get().startNewGame('easy');
        const { board, solution } = get().activeGame!;
        for (const i of board.flatMap((v, at) => (v === 0 ? [at] : []))) {
          get().selectCell(i);
          await get().enterDigit(solution[i] as Digit);
        }
      },
      useHint: async () => {
        await get().startNewGame('easy');
        await get().openHintPreview();
        return get().applyPreviewedHint();
      },
    };
  }

  it('uploads guest progress on sign-in and restores it on a second device', async () => {
    const phone = await launchDevice();
    await phone.win();
    await phone.win();
    expect(phone.get().pendingSyncCount).toBeGreaterThan(0);
    await phone.signIn('ada');
    expect(phone.get()).toMatchObject({ pendingSyncCount: 0, syncStatus: 'idle' });
    expect(phone.get().player).toMatchObject({ accountStatus: 'linked', displayName: 'Ada' });
    expect(phone.get().lastSyncAt).not.toBeNull();
    expect(phone.solved()).toBe(2);

    const tablet = await launchDevice();
    await tablet.win();
    await tablet.signIn('ada');
    expect(tablet.solved()).toBe(3);

    // The phone uploads first here, which must not make it miss the tablet's game.
    await phone.win();
    await phone.sync();
    expect(phone.solved()).toBe(4);
    await tablet.sync();
    expect(tablet.solved()).toBe(4);
    expect(tablet.get().statistics.totalXp).toBe(phone.get().statistics.totalXp);
    expect(tablet.get().unlockedAchievementIds).toEqual(phone.get().unlockedAchievementIds);
  });

  it('keeps playing offline and catches up later', async () => {
    const phone = await launchDevice();
    await phone.signIn('ada');
    online = false;
    await phone.win();
    await phone.sync();
    expect(phone.get().syncStatus).toBe('failed');
    expect(phone.solved()).toBe(1);
    online = true;
    await phone.sync();
    expect(phone.get()).toMatchObject({ syncStatus: 'idle', pendingSyncCount: 0 });
  });

  it('shares the daily free hint between devices, including one used as a guest', async () => {
    const phone = await launchDevice();
    expect((await phone.useHint()).ok).toBe(true);
    await phone.signIn('ada');
    expect(phone.get().hintGate.status).toBe('ad_required');

    const tablet = await launchDevice();
    expect(tablet.get().hintGate.status).toBe('free_available');
    await tablet.signIn('ada');
    expect(tablet.get().hintGate.status).toBe('ad_required');
  });

  it('never mixes two accounts on one device, but keeps new guest progress', async () => {
    const phone = await launchDevice();
    await phone.win();
    await phone.signIn('ada');
    await phone.get().signOut();
    expect(phone.get().player!.accountStatus).toBe('guest');
    expect(phone.solved()).toBe(1);

    await phone.win(); // As a guest: belongs to whoever signs in next.
    await phone.signIn('bob');
    expect(phone.solved()).toBe(1);

    await phone.get().signOut();
    await phone.signIn('ada');
    expect(phone.solved()).toBe(1);
  });

  it('restores the account after a local reset', async () => {
    const phone = await launchDevice();
    await phone.win();
    await phone.signIn('ada');
    await phone.get().signOut();
    await phone.get().resetLocalData();
    expect(phone.solved()).toBe(0);
    await phone.signIn('ada');
    expect(phone.solved()).toBe(1);
  });

  it('keeps local progress after deleting the account and can back it up again', async () => {
    const phone = await launchDevice();
    await phone.win();
    await phone.signIn('ada');
    const deletedId = phone.get().player!.cloudPlayerId;
    await phone.get().deleteCloudAccount();
    expect(phone.get().player!.accountStatus).toBe('guest');
    expect(phone.solved()).toBe(1);

    await phone.signIn('ada');
    expect(phone.get().player!.cloudPlayerId).not.toBe(deletedId);
    expect(phone.get().pendingSyncCount).toBe(0);
    const tablet = await launchDevice();
    await tablet.signIn('ada');
    expect(tablet.solved()).toBe(1);
  });

  it('asks for a new sign-in when the session is gone, without losing anything', async () => {
    const phone = await launchDevice();
    await phone.signIn('ada');
    await phone.tokenStore.saveTokens({ accessToken: 'expired', refreshToken: 'revoked-refresh-token' });
    await phone.win();
    await phone.sync();
    expect(phone.get().syncStatus).toBe('signed_out');
    expect(phone.get().player!.accountStatus).toBe('linked');
    await phone.signIn('ada');
    expect(phone.get()).toMatchObject({ syncStatus: 'idle', pendingSyncCount: 0 });
    expect(phone.solved()).toBe(1);
  });

  it('pays a leaderboard coupon out as hints that every device shares', async () => {
    const phone = await launchDevice();
    await phone.signIn('ada');
    await phone.board().run((api) => api.joinLeaderboard());
    await phone.board().run((api) => api.shareDistrict({ latitude: 13.08, longitude: 80.27 }));
    expect(phone.board().overview!.region!.name).toBe('Chennai, Tamil Nadu');
    await expect(phone.board().revealVoucher('not-a-coupon')).rejects.toMatchObject({ status: 404 });
    await phone.win(); // Too fast to be believable, so it earns nothing.
    await phone.board().load();
    expect(phone.board().overview!.weekly!.entries.find((e) => e.isMe)!.trophies).toBe(0);

    await phone.get().startNewGame('easy');
    for (let i = 0; i < 60; i++) phone.get().tick();
    const { board, solution } = phone.get().activeGame!;
    for (const i of board.flatMap((v, at) => (v === 0 ? [at] : []))) {
      phone.get().selectCell(i);
      await phone.get().enterDigit(solution[i] as Digit);
    }
    await phone.board().load();
    expect(phone.board().overview!.weekly!.entries.find((e) => e.isMe)!.trophies).toBe(20);

    await leaderboard.finalizeEndedPeriods(new Date(Date.now() + 8 * 86_400_000));
    await phone.board().load();
    const coupon = phone.board().overview!.coupons[0]!;
    await phone.board().redeem(coupon.id);
    expect(phone.board().overview!.coupons.find((c) => c.id === coupon.id)!.redeemed).toBe(true);
    expect(phone.get().hintGate.availableCredits).toBe(coupon.hints);

    const tablet = await launchDevice();
    await tablet.signIn('ada');
    expect(tablet.get().hintGate.availableCredits).toBe(coupon.hints);
    expect((await tablet.useHint()).ok).toBe(true); // The free daily hint goes first.
    expect((await tablet.useHint()).ok).toBe(true);
    expect(tablet.get().hintGate.availableCredits).toBe(coupon.hints - 1);
    await tablet.sync();
    await phone.get().refresh();
    expect(phone.get().hintGate.availableCredits).toBe(coupon.hints - 1);

    await phone.get().signOut();
    expect(phone.get().hintGate.availableCredits).toBe(0);
    await phone.board().load();
    expect(phone.board().overview).toBeNull();
  });

  it('leaves the device a guest when sign-in fails', async () => {
    const phone = await launchDevice();
    await phone.win();
    online = false;
    await expect(phone.signIn('ada')).rejects.toThrow();
    expect(phone.get().player!.accountStatus).toBe('guest');
    expect(phone.solved()).toBe(1);
  });
});
