import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runMigrations, type SqlDatabase } from '../src/data/sqlite/database';
import { GameRepository, SettingsRepository, SyncRepository } from '../src/data/repositories';
import { commitDigit, createGameSession, redoMove, undoMove } from '../src/domain/gameplay';
import {
  generateDailyPuzzle,
  generateDailyPuzzleAsync,
  generatePuzzle,
  type Digit,
} from '../src/domain/sudoku';
import { ApiClient, ApiError, type SecureTokenStore } from '../src/services/api/apiClient';
import { SyncService } from '../src/services/sync/syncService';
import { formatDayLabel, formatTimeUntil } from '../src/shared/utils';
import { createNodeSqliteAdapter } from './helpers/nodeSqlite';

const AT = '2026-12-20T10:00:00Z';
const newGame = (id: string, seed = id) =>
  createGameSession({ id, generated: generatePuzzle({ difficulty: 'easy', seed }), nowIso: AT });

describe('Storage robustness', () => {
  let db: SqlDatabase;
  let repo: GameRepository;
  beforeEach(async () => {
    db = createNodeSqliteAdapter();
    await runMigrations(db);
    repo = new GameRepository(db);
  });

  it('skips unreadable saved games and settings instead of failing to start', async () => {
    await repo.saveActiveGame(newGame('good'));
    await repo.saveActiveGame({ ...newGame('bad'), updatedAt: '2026-12-21T10:00:00Z' });
    await db.runAsync("UPDATE active_games SET board_json = '{oops' WHERE id = 'bad'");
    expect((await repo.listInProgressGames()).map((g) => g.id)).toEqual(['good']);

    await db.runAsync("INSERT INTO local_settings VALUES ('theme', '{oops', 'x')");
    await db.runAsync("INSERT INTO local_settings VALUES ('autoCleanNotes', 'false', 'x')");
    const settings = await new SettingsRepository(db).getSettings();
    expect(settings).toMatchObject({ theme: 'system', autoCleanNotes: false });
  });

  it('loads games saved with the old undo format, without their undo history', async () => {
    await repo.saveActiveGame(newGame('old'));
    await db.runAsync(`UPDATE active_games SET undo_stack_json = '[{"before":{},"after":{}}]'`);
    expect((await repo.getActiveGameById('old'))!.undoStack).toEqual([]);
  });

  it('closes orphaned games but keeps the newest one', async () => {
    const orphan = newGame('orphan');
    const cell = orphan.puzzle.indexOf(0);
    const played = commitDigit(orphan, cell, orphan.solution[cell] as Digit, { autoCleanNotes: true }, AT);
    await repo.saveActiveGame(played.state);
    await repo.saveActiveGame({ ...newGame('latest'), updatedAt: '2026-12-21T10:00:00Z' });
    await repo.closeOrphanedGames(() => 'evt', AT);
    expect((await repo.listInProgressGames()).map((g) => g.id)).toEqual(['latest']);
    expect((await repo.listCompletedGames()).map((g) => g.outcome)).toEqual(['abandoned']);
  });

  it('keeps the full history, so XP does not shrink for long-time players', async () => {
    for (let i = 0; i < 510; i++) {
      await db.runAsync(
        "INSERT INTO completed_games VALUES (?, 'p', 'easy', 'completed', 60, 0, 0, 0, ?, ?, ?)",
        [`g${i}`, AT, AT, `e${i}`],
      );
    }
    expect(await repo.listCompletedGames()).toHaveLength(510);
  });

  it('keeps queued results through auth, routing and server errors', async () => {
    const sync = new SyncRepository(db);
    await sync.enqueue({ eventId: 'e1', eventType: 'xp_earned', payload: {}, createdAt: AT });
    let now = Date.parse(AT);
    for (const status of [401, 403, 404, 429, 500, 503]) {
      const api = {
        uploadSyncEvents: vi.fn().mockRejectedValue(new ApiError(status, 'X', 'x')),
      } as unknown as ApiClient;
      now += 86_400_000;
      const result = await new SyncService(sync, api, async () => true, () => new Date(now)).flushOutbox();
      expect(result.deferred).toBe(1);
    }
    expect(await sync.countPending()).toBe(1);
  });
});

describe('Undo history', () => {
  it('restores digits and auto-cleaned notes exactly, both ways', () => {
    const start = newGame('undo');
    const [a, b] = start.puzzle.flatMap((v, i) => (v === 0 ? [i] : [])) as [number, number];
    const noted = {
      ...start,
      notes: start.notes.map((n, i) => (i === a || i === b ? ([1, 2, 3, 4, 5, 6, 7, 8, 9] as Digit[]) : n)),
    };
    const after = commitDigit(noted, a, start.solution[a] as Digit, { autoCleanNotes: true }, AT).state;
    const undone = undoMove(after, AT);
    expect([undone.board, undone.notes]).toEqual([noted.board, noted.notes]);
    const redone = redoMove(undone, AT);
    expect([redone.board, redone.notes]).toEqual([after.board, after.notes]);
  });
});

describe('Puzzle generation', () => {
  it('gives the same daily puzzle whether or not it yields to the UI', async () => {
    for (const day of ['2026-12-20', '2026-12-24', '2027-01-01']) {
      expect(await generateDailyPuzzleAsync(day)).toEqual(generateDailyPuzzle(day));
    }
  });
});

describe('API client', () => {
  const tokenStore = () => {
    let tokens: { accessToken: string; refreshToken: string } | null = {
      accessToken: 'a',
      refreshToken: 'r',
    };
    return {
      getTokens: async () => tokens,
      saveTokens: async (t) => void (tokens = t),
      clearTokens: async () => void (tokens = null),
    } satisfies SecureTokenStore;
  };

  it.each([
    [503, true],
    [429, true],
    [401, false],
  ])('when token refresh answers %i, stays signed in: %s', async (status, staysSignedIn) => {
    const store = tokenStore();
    const fetchImpl = vi.fn(async (url: unknown) =>
      String(url).endsWith('/auth/refresh')
        ? new Response('{}', { status })
        : new Response('{}', { status: 401 }),
    );
    const api = new ApiClient({ baseUrl: 'https://x', tokenStore: store, fetchImpl });
    await expect(api.getMe()).rejects.toBeInstanceOf(ApiError);
    expect((await store.getTokens()) !== null).toBe(staysSignedIn);
  });

  it('gives up on a stalled connection', async () => {
    const fetchImpl = ((_url: unknown, init?: RequestInit) =>
      new Promise((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      })) as typeof fetch;
    const api = new ApiClient({ baseUrl: 'https://x', tokenStore: tokenStore(), fetchImpl, timeoutMs: 20 });
    await expect(api.getMe()).rejects.toThrow('aborted');
  });
});

describe('Formatting', () => {
  it('formats the UTC day and the time until the next hint', () => {
    expect(formatDayLabel('2026-12-04')).toBe('December 4');
    const now = new Date('2026-12-20T18:47:30Z');
    expect(formatTimeUntil('2026-12-21T00:00:00Z', now)).toBe('5h 13m');
    expect(formatTimeUntil('2026-12-20T18:47:40Z', now)).toBe('1m');
  });
});
