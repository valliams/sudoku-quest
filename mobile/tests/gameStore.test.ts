import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runMigrations, serializeDatabase, type SqlDatabase } from '../src/data/sqlite/database';
import {
  GameRepository,
  HintRepository,
  PlayerRepository,
  SettingsRepository,
  SyncRepository,
} from '../src/data/repositories';
import { UnavailableRewardedAdAdapter } from '../src/services/ads/rewardedAdAdapter';
import type { ApiClient } from '../src/services/api/apiClient';
import { EntitlementService } from '../src/services/entitlement/entitlementService';
import { SyncService } from '../src/services/sync/syncService';
import type { Digit } from '../src/domain/sudoku';
import { createNodeSqliteAdapter } from './helpers/nodeSqlite';

const holder = vi.hoisted(() => ({ get: null as null | (() => Promise<unknown>) }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('../src/app/container', () => ({ getAppContainer: () => holder.get!() }));

/** Every statement takes a moment, like real storage, so ordering bugs surface. */
function withLatency(db: SqlDatabase): SqlDatabase {
  const wait = () => new Promise((r) => setTimeout(r, 1));
  return {
    execAsync: async (sql) => (await wait(), db.execAsync(sql)),
    runAsync: async (sql, p) => (await wait(), db.runAsync(sql, p)),
    getFirstAsync: async <T>(sql: string, p?: never) => (await wait(), db.getFirstAsync<T>(sql, p)),
    getAllAsync: async <T>(sql: string, p?: never) => (await wait(), db.getAllAsync<T>(sql, p)),
    withTransactionAsync: async (fn) => (await wait(), db.withTransactionAsync(fn)),
  };
}

let db: SqlDatabase;
let gameRepo: GameRepository;
let syncRepo: SyncRepository;

/** Fresh store on top of `db`, i.e. an app launch. */
async function launch() {
  vi.resetModules();
  const { useGameStore } = await import('../src/state/gameStore');
  await useGameStore.getState().bootstrap();
  return useGameStore;
}
type Store = Awaited<ReturnType<typeof launch>>;

const settle = async (store: Store) => {
  await store.getState().saveProgress();
  await store.getState().refresh();
};
const emptyCells = (store: Store) =>
  store.getState().activeGame!.board.flatMap((v, i) => (v === 0 ? [i] : []));
const right = (store: Store, i: number) => store.getState().activeGame!.solution[i] as Digit;
const wrong = (store: Store, i: number) => ((right(store, i) % 9) + 1) as Digit;
const enter = (store: Store, i: number, d: Digit) => {
  store.getState().selectCell(i);
  return store.getState().enterDigit(d);
};
const solve = async (store: Store) => {
  let last;
  for (const i of emptyCells(store)) last = await enter(store, i, right(store, i));
  return last;
};

beforeEach(async () => {
  const raw = createNodeSqliteAdapter();
  await runMigrations(raw);
  db = serializeDatabase(withLatency(raw));
  gameRepo = new GameRepository(db);
  syncRepo = new SyncRepository(db);
  const guest = async () => false;
  const api = {} as ApiClient;
  const container = {
    gameRepo,
    syncRepo,
    playerRepo: new PlayerRepository(db),
    settingsRepo: new SettingsRepository(db),
    apiClient: api,
    syncService: new SyncService(syncRepo, api, guest),
    entitlementService: new EntitlementService(
      new HintRepository(db),
      api,
      new UnavailableRewardedAdAdapter(),
      guest,
    ),
  };
  holder.get = async () => container;
});

describe('Game store', () => {
  it('keeps every move when digits are entered faster than they are saved', async () => {
    const store = await launch();
    await store.getState().startNewGame('easy');
    const cells = emptyCells(store).slice(0, 6);
    await Promise.all(
      cells.map((i) => {
        const move = enter(store, i, right(store, i));
        store.getState().tick();
        return move;
      }),
    );
    for (const i of cells) expect(store.getState().activeGame!.board[i]).toBe(right(store, i));
    await settle(store);

    const reopened = await launch();
    expect(reopened.getState().inProgressGames[0]!.board).toEqual(store.getState().activeGame!.board);
  });

  it('records a solved game once, even with timer saves racing the final move', async () => {
    const store = await launch();
    await store.getState().startNewGame('easy');
    for (let i = 0; i < 4; i++) store.getState().tick();
    const stale = store.getState().activeGame!;
    const cells = emptyCells(store);
    for (const i of cells.slice(0, -1)) await enter(store, i, right(store, i));
    store.getState().tick();
    const last = cells.at(-1)!;
    expect(await enter(store, last, right(store, last))).toBe('completed');
    await gameRepo.saveActiveGame(stale);
    await settle(store);

    const reopened = await launch();
    expect(reopened.getState().inProgressGames).toHaveLength(0);
    expect(reopened.getState().statistics.gamesCompleted).toBe(1);
    expect(store.getState().newAchievementIds).toContain('first_victory');
  });

  it('records a replaced game as abandoned and never brings it back', async () => {
    const store = await launch();
    await store.getState().startNewGame('easy');
    const first = emptyCells(store)[0]!;
    await enter(store, first, right(store, first));
    await store.getState().startNewGame('easy');
    expect(store.getState().statistics.gamesAbandoned).toBe(1);

    await solve(store);
    await settle(store);
    expect(store.getState().inProgressGames).toHaveLength(0);
    expect(store.getState().statistics.gamesCompleted).toBe(1);
  });

  it('does not count a replaced game that was never played', async () => {
    const store = await launch();
    await store.getState().startNewGame('easy');
    await store.getState().startNewGame('easy');
    expect(store.getState().statistics.gamesStarted).toBe(0);
    expect(store.getState().inProgressGames).toHaveLength(1);
  });

  it('resumes the daily challenge, keeps the regular game, and rewards a solve only once', async () => {
    const store = await launch();
    await store.getState().startNewGame('easy');
    const regularId = store.getState().activeGame!.id;

    expect(await store.getState().startDailyChallenge()).toBe(true);
    const dailyId = store.getState().activeGame!.id;
    expect(dailyId).not.toBe(regularId);
    expect(store.getState().openGame(regularId)).toBe(true);
    await store.getState().startDailyChallenge();
    expect(store.getState().activeGame!.id).toBe(dailyId);

    expect(await solve(store)).toBe('completed');
    await settle(store);
    const xp = store.getState().statistics.totalXp;
    expect(await store.getState().startDailyChallenge()).toBe(false);
    expect(store.getState().statistics.totalXp).toBe(xp);
    expect(store.getState().inProgressGames.map((g) => g.id)).toEqual([regularId]);
  });

  it('locks harder difficulties until the level is reached, and again after a reset', async () => {
    const store = await launch();
    expect(await store.getState().startNewGame('medium')).toBe(false);
    expect(store.getState().lastError).toBe('Medium unlocks at Level 3.');
    expect(store.getState().activeGame).toBeNull();

    // Level 3 needs 600 XP; a flawless, hint-free Easy win is worth 110.
    for (let win = 1; win <= 5; win++) {
      await store.getState().startNewGame('easy');
      await solve(store);
      expect(store.getState().newDifficulties).toEqual([]);
    }
    expect(await store.getState().startNewGame('medium')).toBe(false);
    await store.getState().startNewGame('easy');
    await solve(store);
    expect(store.getState().newDifficulties).toEqual(['medium']);

    const reopened = await launch();
    expect(await reopened.getState().startNewGame('hard')).toBe(false);
    expect(await reopened.getState().startNewGame('medium')).toBe(true);
    expect(reopened.getState().activeGame!.difficulty).toBe('medium');

    await reopened.getState().resetLocalData();
    expect(await reopened.getState().startNewGame('medium')).toBe(false);
  });

  it('ends the game on the third mistake', async () => {
    const store = await launch();
    await store.getState().startNewGame('easy');
    const [a, b, c] = emptyCells(store) as [number, number, number];
    expect(await enter(store, a, wrong(store, a))).toBe('mistake');
    store.getState().undo();
    expect(await enter(store, b, wrong(store, b))).toBe('mistake');
    expect(await enter(store, c, wrong(store, c))).toBe('failed');
    await settle(store);
    expect(store.getState().statistics.gamesFailed).toBe(1);
  });

  it('spends exactly one free hint, even when tapped twice, and a reset does not refill it', async () => {
    const store = await launch();
    await store.getState().startNewGame('easy');
    await store.getState().openHintPreview();
    const target = store.getState().pendingHintPreview!.targetIndex;
    expect(store.getState().selectedIndex).toBeNull(); // the location is not given away for free

    const results = await Promise.all([
      store.getState().applyPreviewedHint(),
      store.getState().applyPreviewedHint(),
    ]);
    expect(results.map((r) => r.ok)).toEqual([true, false]);
    const game = store.getState().activeGame!;
    expect(game.hintsUsed).toBe(1);
    expect(game.board[target]).toBe(game.solution[target]);
    expect(store.getState().hintGate.status).toBe('ad_required');
    expect(store.getState().rewardedAdsAvailable).toBe(false);

    await store.getState().resetLocalData();
    expect(store.getState().activeGame).toBeNull();
    expect(store.getState().hintGate.status).toBe('ad_required');
  });

  it('does not spend the hint when the board cannot be saved', async () => {
    const store = await launch();
    await store.getState().startNewGame('easy');
    await store.getState().openHintPreview();
    const spy = vi.spyOn(gameRepo, 'saveActiveGame').mockRejectedValueOnce(new Error('disk full'));
    expect((await store.getState().applyPreviewedHint()).ok).toBe(false);
    spy.mockRestore();
    await settle(store);
    expect(store.getState().hintGate.status).toBe('free_available');
    expect(store.getState().activeGame!.hintsUsed).toBe(0);
  });

  it('reports a failed autosave and clears the warning after the next good one', async () => {
    const store = await launch();
    await store.getState().startNewGame('easy');
    const [a, b] = emptyCells(store) as [number, number];
    vi.spyOn(gameRepo, 'saveActiveGame').mockRejectedValueOnce(new Error('disk full'));
    await enter(store, a, right(store, a));
    await vi.waitFor(() => expect(store.getState().saveFailed).toBe(true));
    await enter(store, b, right(store, b));
    await settle(store);
    expect(store.getState().saveFailed).toBe(false);
  });

  it('can retry after a failed start', async () => {
    const working = holder.get!;
    holder.get = async () => {
      throw new Error('locked');
    };
    const store = await launch();
    expect(store.getState().initialized).toBe(false);
    expect(store.getState().lastError).toBe('locked');
    holder.get = working;
    await store.getState().bootstrap();
    expect(store.getState().initialized).toBe(true);
  });
});
