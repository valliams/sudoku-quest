import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runMigrations, type SqlDatabase, type SqlExecutor, type SqlParam } from '../src/data/sqlite/database';
import {
  GameRepository,
  HintRepository,
  PlayerRepository,
  SettingsRepository,
  SyncRepository,
} from '../src/data/repositories';
import { generatePuzzle } from '../src/domain/sudoku';
import { commitDigit, createGameSession } from '../src/domain/gameplay';
import { ApiClient, ApiError } from '../src/services/api/apiClient';
import { SyncService } from '../src/services/sync/syncService';

function createNodeSqliteAdapter(): SqlDatabase {
  const native = new DatabaseSync(':memory:');
  const executor: SqlExecutor = {
    async execAsync(sql: string) {
      native.exec(sql);
    },
    async runAsync(sql: string, params: readonly SqlParam[] = []) {
      const stmt = native.prepare(sql);
      const res = stmt.run(...params);
      return { changes: Number(res.changes), lastInsertRowId: Number(res.lastInsertRowid) };
    },
    async getFirstAsync<T>(sql: string, params: readonly SqlParam[] = []) {
      const stmt = native.prepare(sql);
      const row = stmt.get(...params);
      return (row as T | undefined) ?? null;
    },
    async getAllAsync<T>(sql: string, params: readonly SqlParam[] = []) {
      const stmt = native.prepare(sql);
      return stmt.all(...params) as T[];
    },
  };
  return {
    ...executor,
    async withTransactionAsync<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
      native.exec('BEGIN IMMEDIATE');
      try {
        const result = await fn(executor);
        native.exec('COMMIT');
        return result;
      } catch (err) {
        native.exec('ROLLBACK');
        throw err;
      }
    },
  };
}

describe('Real SQLite Repositories & Durable Sync Outbox', () => {
  let db: SqlDatabase;
  let playerRepo: PlayerRepository;
  let gameRepo: GameRepository;
  let hintRepo: HintRepository;
  let syncRepo: SyncRepository;
  let settingsRepo: SettingsRepository;

  beforeEach(async () => {
    db = createNodeSqliteAdapter();
    await runMigrations(db, '2026-12-20T10:00:00Z');
    playerRepo = new PlayerRepository(db);
    gameRepo = new GameRepository(db);
    hintRepo = new HintRepository(db);
    syncRepo = new SyncRepository(db);
    settingsRepo = new SettingsRepository(db);
  });

  it('persists guest identity, settings, and exact active game state across recovery', async () => {
    const guest = await playerRepo.getOrCreateGuest(() => 'guest-uuid-1', '2026-12-20T10:00:00Z');
    expect(guest.accountStatus).toBe('guest');
    const sameGuest = await playerRepo.getOrCreateGuest(() => 'different-uuid');
    expect(sameGuest.id).toBe('guest-uuid-1');

    await settingsRepo.updateSetting('theme', 'dark');
    const settings = await settingsRepo.getSettings();
    expect(settings.theme).toBe('dark');
    expect(settings.autoCleanNotes).toBe(true);

    const generated = generatePuzzle({ difficulty: 'easy', seed: 'sqlite-recover', maxAttempts: 15 });
    let state = createGameSession({ id: 'game-rec-1', generated, nowIso: '2026-12-20T10:00:00Z' });
    const emptyIdx = state.puzzle.indexOf(0);
    const wrong = (state.solution[emptyIdx] === 9 ? 1 : state.solution[emptyIdx]! + 1) as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
    state = commitDigit(state, emptyIdx, wrong, { autoCleanNotes: true }, '2026-12-20T10:00:05Z').state;
    state = { ...state, elapsedSeconds: 47 };

    await gameRepo.saveActiveGame(state);

    const recovered = await gameRepo.getLatestResumableGame();
    expect(recovered).not.toBeNull();
    expect(recovered!.id).toBe('game-rec-1');
    expect(recovered!.elapsedSeconds).toBe(47);
    expect(recovered!.mistakes).toBe(1);
    expect(recovered!.livesRemaining).toBe(2);
    expect(recovered!.board[emptyIdx]).toBe(wrong);
    expect(recovered!.undoStack).toHaveLength(1);
  });

  it('atomically finalizes completed games and enqueues sync outbox events', async () => {
    const generated = generatePuzzle({ difficulty: 'medium', seed: 'finalize-test', maxAttempts: 15 });
    const state = createGameSession({ id: 'game-fin-1', generated, nowIso: '2026-12-20T10:00:00Z' });

    await gameRepo.finalizeGame({
      state,
      outcome: 'completed',
      resultEventId: 'evt-game-1',
      xpEventId: 'evt-xp-1',
      endedAt: '2026-12-20T10:12:00Z',
    });

    const resumable = await gameRepo.getLatestResumableGame();
    expect(resumable).toBeNull();

    const completed = await gameRepo.listCompletedGames();
    expect(completed).toHaveLength(1);
    expect(completed[0]!.resultEventId).toBe('evt-game-1');

    const pending = await syncRepo.getPendingBatch(10, '2026-12-20T10:15:00Z');
    expect(pending.map((e) => e.eventType).sort()).toEqual(['game_completed', 'xp_earned']);
  });

  it('enforces one daily free hint per UTC date and single-use reward credits', async () => {
    const first = await hintRepo.recordDailyFreeHintUsage({
      usageEventId: 'hint-evt-1',
      gameId: 'g1',
      entitlementDate: '2026-12-20',
      consumedAt: '2026-12-20T10:00:00Z',
    });
    expect(first).toEqual({ recorded: true, alreadyUsed: false });

    const second = await hintRepo.recordDailyFreeHintUsage({
      usageEventId: 'hint-evt-2',
      gameId: 'g1',
      entitlementDate: '2026-12-20',
      consumedAt: '2026-12-20T10:05:00Z',
    });
    expect(second).toEqual({ recorded: false, alreadyUsed: true });

    await hintRepo.upsertVerifiedCredit({
      creditId: 'cred-1',
      rewardSessionId: 'sess-1',
      grantedAt: '2026-12-20T10:10:00Z',
    });
    expect(await hintRepo.getAvailableCredits()).toHaveLength(1);

    const consume1 = await hintRepo.consumeRewardCredit({
      creditId: 'cred-1',
      usageEventId: 'use-1',
      gameId: 'g1',
      consumedAt: '2026-12-20T10:11:00Z',
    });
    expect(consume1).toEqual({ consumed: true, alreadyConsumedBySameEvent: false });

    // Idempotent replay with same usageEventId
    const replay = await hintRepo.consumeRewardCredit({
      creditId: 'cred-1',
      usageEventId: 'use-1',
      gameId: 'g1',
      consumedAt: '2026-12-20T10:11:01Z',
    });
    expect(replay).toEqual({ consumed: true, alreadyConsumedBySameEvent: true });

    // Different event cannot double-spend the same credit
    const doubleSpend = await hintRepo.consumeRewardCredit({
      creditId: 'cred-1',
      usageEventId: 'use-2',
      gameId: 'g1',
      consumedAt: '2026-12-20T10:12:00Z',
    });
    expect(doubleSpend).toEqual({ consumed: false, alreadyConsumedBySameEvent: false });
  });

  it('handles sync acknowledgements, duplicates, permanent 4xx rejections, and backoff retries', async () => {
    await syncRepo.enqueue({
      eventId: 'evt-1',
      eventType: 'game_completed',
      payload: { gameId: 'g1' },
      createdAt: '2026-12-20T10:00:00Z',
    });
    await syncRepo.enqueue({
      eventId: 'evt-2',
      eventType: 'xp_earned',
      payload: { amount: 50 },
      createdAt: '2026-12-20T10:00:01Z',
    });

    const uploadMock = vi.fn().mockResolvedValueOnce({
      results: [
        { eventId: 'evt-1', status: 'accepted' },
        { eventId: 'evt-2', status: 'duplicate' },
      ],
      nextCursor: 'cursor-2',
      serverTime: '2026-12-20T10:01:00Z',
    });

    const fakeApi = { uploadSyncEvents: uploadMock } as unknown as ApiClient;
    const syncService = new SyncService(syncRepo, fakeApi, async () => true, () => new Date('2026-12-20T10:01:00Z'));

    const res = await syncService.flushOutbox();
    expect(res).toEqual({ uploaded: 2, accepted: 1, duplicates: 1, rejected: 0, deferred: 0 });
    expect(await syncRepo.countPending()).toBe(0);
    expect(await syncRepo.getMetadata('sync_cursor')).toBe('cursor-2');

    // Transient failure schedules exponential backoff
    await syncRepo.enqueue({
      eventId: 'evt-3',
      eventType: 'xp_earned',
      payload: { amount: 100 },
      createdAt: '2026-12-20T10:02:00Z',
    });
    uploadMock.mockRejectedValueOnce(new Error('Network offline'));
    const failRes = await syncService.flushOutbox();
    expect(failRes.deferred).toBe(1);
    expect(await syncRepo.countPending()).toBe(1);
    // Immediate retry before backoff window should not fetch it
    expect(await syncRepo.getPendingBatch(10, '2026-12-20T10:01:00Z')).toHaveLength(0);

    // Permanent 4xx rejects cleanly instead of looping forever
    uploadMock.mockRejectedValueOnce(new ApiError(400, 'BAD_PAYLOAD', 'Invalid schema'));
    const futureSync = new SyncService(syncRepo, fakeApi, async () => true, () => new Date('2026-12-20T11:00:00Z'));
    const permRes = await futureSync.flushOutbox();
    expect(permRes.rejected).toBe(1);
    expect(await syncRepo.countPending()).toBe(0);
  });
});
