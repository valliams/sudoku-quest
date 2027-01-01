import type { SqlDatabase, SqlExecutor } from '../sqlite/database';
import type { ActiveGameState, GameOutcome, UndoEntry } from '../../domain/gameplay/types';
import { hasPlayerProgress } from '../../domain/gameplay/rules';
import type { CompletedGameSummary } from '../../domain/progression/xp';
import type { Difficulty, Grid, NotesGrid } from '../../domain/sudoku/types';
import { calculateGameXp } from '../../domain/progression/xp';

export interface FinalizeGameParams {
  state: ActiveGameState;
  outcome: GameOutcome;
  resultEventId: string;
  xpEventId?: string;
  endedAt: string;
}

interface ActiveGameRow {
  id: string;
  puzzle_id: string;
  difficulty: Difficulty;
  puzzle_json: string;
  solution_json: string;
  board_json: string;
  notes_json: string;
  undo_stack_json: string;
  redo_stack_json: string;
  hinted_indices_json: string;
  mistakes: number;
  lives_remaining: number;
  hints_used: number;
  elapsed_seconds: number;
  status: ActiveGameState['status'];
  generator_version: string;
  seed: string;
  is_daily_challenge: number;
  daily_date: string | null;
  started_at: string;
  updated_at: string;
}

interface CompletedGameRow {
  id: string;
  puzzle_id: string;
  difficulty: Difficulty;
  outcome: GameOutcome;
  duration_seconds: number;
  mistakes: number;
  hints_used: number;
  is_daily_challenge: number;
  started_at: string;
  ended_at: string;
  result_event_id: string;
}

/** Drops undo history written in an older format instead of failing to load the game. */
function parseUndoStack(json: string): UndoEntry[] {
  const entries = JSON.parse(json) as Partial<UndoEntry>[];
  return entries.every((e) => Array.isArray(e.changes)) ? (entries as UndoEntry[]) : [];
}

function tryMapActiveRow(row: ActiveGameRow): ActiveGameState | null {
  try {
    const game = mapActiveRow(row);
    const grids = [game.puzzle, game.solution, game.board, game.notes];
    return grids.every((g) => Array.isArray(g) && g.length === 81) ? game : null;
  } catch {
    return null;
  }
}

function mapActiveRow(row: ActiveGameRow): ActiveGameState {
  return {
    id: row.id,
    puzzleId: row.puzzle_id,
    difficulty: row.difficulty,
    puzzle: JSON.parse(row.puzzle_json) as Grid,
    solution: JSON.parse(row.solution_json) as Grid,
    board: JSON.parse(row.board_json) as Grid,
    notes: JSON.parse(row.notes_json) as NotesGrid,
    undoStack: parseUndoStack(row.undo_stack_json),
    redoStack: parseUndoStack(row.redo_stack_json),
    hintedIndices: JSON.parse(row.hinted_indices_json) as number[],
    mistakes: row.mistakes,
    livesRemaining: row.lives_remaining,
    hintsUsed: row.hints_used,
    elapsedSeconds: row.elapsed_seconds,
    status: row.status,
    generatorVersion: row.generator_version,
    seed: row.seed,
    isDailyChallenge: row.is_daily_challenge === 1,
    dailyDate: row.daily_date,
    startedAt: row.started_at,
    updatedAt: row.updated_at,
  };
}

function mapCompletedRow(row: CompletedGameRow): CompletedGameSummary {
  return {
    id: row.id,
    puzzleId: row.puzzle_id,
    difficulty: row.difficulty,
    outcome: row.outcome,
    durationSeconds: row.duration_seconds,
    mistakes: row.mistakes,
    hintsUsed: row.hints_used,
    isDailyChallenge: row.is_daily_challenge === 1,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    resultEventId: row.result_event_id,
  };
}

function toSyncPayload(game: CompletedGameSummary): Record<string, unknown> {
  return {
    gameId: game.id,
    puzzleId: game.puzzleId,
    difficulty: game.difficulty,
    outcome: game.outcome,
    durationSeconds: game.durationSeconds,
    mistakes: game.mistakes,
    hintsUsed: game.hintsUsed,
    isDailyChallenge: game.isDailyChallenge ?? false,
    startedAt: game.startedAt,
    endedAt: game.endedAt,
  };
}

export class GameRepository {
  constructor(private readonly db: SqlDatabase) {}

  /** Upserts an in-progress game. A finished game is immutable: late saves are ignored. */
  async saveActiveGame(state: ActiveGameState, executor: SqlExecutor = this.db): Promise<void> {
    await executor.runAsync(
      `INSERT INTO active_games (
        id, puzzle_id, difficulty, puzzle_json, solution_json, board_json, notes_json,
        undo_stack_json, redo_stack_json, hinted_indices_json,
        mistakes, lives_remaining, hints_used, elapsed_seconds, status,
        generator_version, seed, is_daily_challenge, daily_date, started_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        board_json = excluded.board_json,
        notes_json = excluded.notes_json,
        undo_stack_json = excluded.undo_stack_json,
        redo_stack_json = excluded.redo_stack_json,
        hinted_indices_json = excluded.hinted_indices_json,
        mistakes = excluded.mistakes,
        lives_remaining = excluded.lives_remaining,
        hints_used = excluded.hints_used,
        elapsed_seconds = excluded.elapsed_seconds,
        status = excluded.status,
        updated_at = excluded.updated_at
      WHERE active_games.status IN ('active', 'paused')`,
      [
        state.id,
        state.puzzleId,
        state.difficulty,
        JSON.stringify(state.puzzle),
        JSON.stringify(state.solution),
        JSON.stringify(state.board),
        JSON.stringify(state.notes),
        JSON.stringify(state.undoStack),
        JSON.stringify(state.redoStack),
        JSON.stringify(state.hintedIndices),
        state.mistakes,
        state.livesRemaining,
        state.hintsUsed,
        state.elapsedSeconds,
        state.status,
        state.generatorVersion,
        state.seed,
        state.isDailyChallenge ? 1 : 0,
        state.dailyDate,
        state.startedAt,
        state.updatedAt,
      ],
    );
  }

  /** Timer-only autosave; avoids rewriting the board and undo history every few seconds. */
  async saveElapsed(id: string, elapsedSeconds: number): Promise<void> {
    await this.db.runAsync(
      `UPDATE active_games SET elapsed_seconds = MAX(elapsed_seconds, ?)
       WHERE id = ? AND status IN ('active', 'paused')`,
      [elapsedSeconds, id],
    );
  }

  /** In-progress games, most recently played first. Unreadable rows are skipped. */
  async listInProgressGames(executor: SqlExecutor = this.db): Promise<ActiveGameState[]> {
    const rows = await executor.getAllAsync<ActiveGameRow>(
      `SELECT * FROM active_games
       WHERE status IN ('active', 'paused')
       ORDER BY updated_at DESC`,
    );
    return rows.map(tryMapActiveRow).filter((g): g is ActiveGameState => g !== null);
  }

  async getLatestResumableGame(): Promise<ActiveGameState | null> {
    return (await this.listInProgressGames())[0] ?? null;
  }

  /**
   * Saves a new game and closes the one it replaces. There is one regular and one daily slot.
   * Replaced games the player actually touched are recorded as abandoned.
   */
  async startGame(state: ActiveGameState, generateId: () => string): Promise<void> {
    await this.db.withTransactionAsync(async (tx) => {
      const replaced = (await this.listInProgressGames(tx)).filter(
        (g) => g.isDailyChallenge === state.isDailyChallenge && g.id !== state.id,
      );
      await this.closeGames(tx, replaced, generateId, state.startedAt);
      await this.saveActiveGame(state, tx);
    });
  }

  /** Keeps only the newest game per slot (older builds could leave orphans behind). */
  async closeOrphanedGames(generateId: () => string, nowIso: string): Promise<void> {
    await this.db.withTransactionAsync(async (tx) => {
      const seen = new Set<boolean>();
      const orphans = (await this.listInProgressGames(tx)).filter((g) => {
        if (seen.has(g.isDailyChallenge)) return true;
        seen.add(g.isDailyChallenge);
        return false;
      });
      await this.closeGames(tx, orphans, generateId, nowIso);
    });
  }

  private async closeGames(
    tx: SqlExecutor,
    games: ActiveGameState[],
    generateId: () => string,
    nowIso: string,
  ): Promise<void> {
    for (const game of games) {
      if (hasPlayerProgress(game)) {
        await this.writeFinalGame(tx, {
          state: game,
          outcome: 'abandoned',
          resultEventId: generateId(),
          endedAt: nowIso,
        });
      } else {
        await tx.runAsync('DELETE FROM active_games WHERE id = ?', [game.id]);
      }
    }
  }

  async getActiveGameById(id: string): Promise<ActiveGameState | null> {
    const row = await this.db.getFirstAsync<ActiveGameRow>(
      'SELECT * FROM active_games WHERE id = ?',
      [id],
    );
    return row ? tryMapActiveRow(row) : null;
  }

  /**
   * Atomically persists the terminal active game state, appends an immutable
   * `completed_games` record, records `game_events`, and enqueues the durable
   * `sync_outbox` event (and XP event when won) inside ONE SQLite transaction.
   */
  async finalizeGame(params: FinalizeGameParams): Promise<CompletedGameSummary> {
    return this.db.withTransactionAsync((tx) => this.writeFinalGame(tx, params));
  }

  /** Body of `finalizeGame`, for callers that already hold a transaction. */
  async writeFinalGame(tx: SqlExecutor, params: FinalizeGameParams): Promise<CompletedGameSummary> {
    const { state, outcome, resultEventId, xpEventId, endedAt } = params;
    const terminalState: ActiveGameState = {
      ...state,
      status: outcome,
      updatedAt: endedAt,
    };

    const summary: CompletedGameSummary = {
      id: state.id,
      puzzleId: state.puzzleId,
      difficulty: state.difficulty,
      outcome,
      durationSeconds: state.elapsedSeconds,
      mistakes: state.mistakes,
      hintsUsed: state.hintsUsed,
      isDailyChallenge: state.isDailyChallenge,
      startedAt: state.startedAt,
      endedAt,
      resultEventId,
    };

    const syncPayload = toSyncPayload(summary);

    await this.saveActiveGame(terminalState, tx);

    await tx.runAsync(
      `INSERT OR IGNORE INTO completed_games (
        id, puzzle_id, difficulty, outcome, duration_seconds, mistakes,
        hints_used, is_daily_challenge, started_at, ended_at, result_event_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        summary.id,
        summary.puzzleId,
        summary.difficulty,
        summary.outcome,
        summary.durationSeconds,
        summary.mistakes,
        summary.hintsUsed,
        summary.isDailyChallenge ? 1 : 0,
        summary.startedAt,
        summary.endedAt,
        summary.resultEventId,
      ],
    );

    await tx.runAsync(
      `INSERT OR IGNORE INTO game_events (id, game_id, event_type, payload_json, created_at, sync_state)
       VALUES (?, ?, ?, ?, ?, 'pending')`,
      [resultEventId, state.id, 'game_completed', JSON.stringify(syncPayload), endedAt],
    );

    await this.enqueueResult(tx, summary, xpEventId);
    return summary;
  }

  private async enqueueResult(
    tx: SqlExecutor,
    summary: CompletedGameSummary,
    xpEventId: string | undefined,
  ): Promise<void> {
    const enqueue = (eventId: string, eventType: string, payload: Record<string, unknown>) =>
      tx.runAsync(
        `INSERT OR IGNORE INTO sync_outbox (event_id, event_type, schema_version, payload_json, created_at, status)
         VALUES (?, ?, 1, ?, ?, 'pending')`,
        [eventId, eventType, JSON.stringify(payload), summary.endedAt],
      );
    await enqueue(summary.resultEventId, 'game_completed', toSyncPayload(summary));
    const xp = summary.outcome === 'completed' ? calculateGameXp(summary) : 0;
    if (xpEventId && xp > 0) {
      await enqueue(xpEventId, 'xp_earned', { gameId: summary.id, amount: xp, difficulty: summary.difficulty });
    }
  }

  /**
   * After the cloud account is deleted: forgets the account but keeps the whole history here,
   * queued so that it is uploaded in full if the player links another account later.
   */
  async detachFromDeletedAccount(generateId: () => string, todayUtc: string): Promise<void> {
    await this.db.withTransactionAsync(async (tx) => {
      await tx.runAsync(
        `DELETE FROM sync_metadata WHERE key IN ('last_account_id', 'sync_cursor', 'last_sync_at')`,
      );
      await tx.runAsync('DELETE FROM local_reward_credits');
      await tx.runAsync('DELETE FROM hint_entitlement_cache');
      // Today's hint usage is sent again too, so a new account does not refill it.
      await tx.runAsync(
        `DELETE FROM sync_outbox
         WHERE NOT (event_type = 'free_hint_used' AND json_extract(payload_json, '$.entitlementDate') >= ?)`,
        [todayUtc],
      );
      await tx.runAsync(
        `UPDATE sync_outbox SET status = 'pending', attempts = 0, next_attempt_at = NULL, acknowledged_at = NULL`,
      );
      const rows = await tx.getAllAsync<CompletedGameRow>('SELECT * FROM completed_games');
      for (const row of rows) await this.enqueueResult(tx, mapCompletedRow(row), generateId());
    });
  }

  /** Full history: XP, levels and achievements are derived from it, so it must not be truncated. */
  async listCompletedGames(): Promise<CompletedGameSummary[]> {
    const rows = await this.db.getAllAsync<CompletedGameRow>(
      'SELECT * FROM completed_games ORDER BY ended_at DESC',
    );
    return rows.map(mapCompletedRow);
  }

  /** `todayUtc` hint usage is kept so a reset cannot be used to refill the daily free hint. */
  async clearAllLocalGameData(todayUtc: string): Promise<void> {
    await this.db.withTransactionAsync(async (tx) => {
      await tx.runAsync('DELETE FROM game_events');
      await tx.runAsync('DELETE FROM active_games');
      await tx.runAsync('DELETE FROM completed_games');
      await tx.runAsync('DELETE FROM achievements_cache');
      await tx.runAsync('DELETE FROM statistics_cache');
      await tx.runAsync(
        `DELETE FROM hint_usage_events
         WHERE NOT (hint_source = 'daily_free' AND entitlement_date IS NOT NULL AND entitlement_date >= ?)`,
        [todayUtc],
      );
      await tx.runAsync('DELETE FROM sync_outbox');
      // Signing in to the same account again then restores its games from the start.
      await tx.runAsync(`DELETE FROM sync_metadata WHERE key IN ('sync_cursor', 'last_sync_at')`);
    });
  }
}
