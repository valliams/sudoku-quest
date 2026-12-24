import type { SqlDatabase, SqlExecutor } from '../sqlite/database';
import type { ActiveGameState, GameOutcome, UndoEntry } from '../../domain/gameplay/types';
import type { CompletedGameSummary } from '../../domain/progression/xp';
import type { Difficulty, Grid, NotesGrid } from '../../domain/sudoku/types';
import { calculateGameXp } from '../../domain/progression/xp';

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

function mapActiveRow(row: ActiveGameRow): ActiveGameState {
  return {
    id: row.id,
    puzzleId: row.puzzle_id,
    difficulty: row.difficulty,
    puzzle: JSON.parse(row.puzzle_json) as Grid,
    solution: JSON.parse(row.solution_json) as Grid,
    board: JSON.parse(row.board_json) as Grid,
    notes: JSON.parse(row.notes_json) as NotesGrid,
    undoStack: JSON.parse(row.undo_stack_json) as UndoEntry[],
    redoStack: JSON.parse(row.redo_stack_json) as UndoEntry[],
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

export class GameRepository {
  constructor(private readonly db: SqlDatabase) {}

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
        updated_at = excluded.updated_at`,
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

  async getLatestResumableGame(): Promise<ActiveGameState | null> {
    const row = await this.db.getFirstAsync<ActiveGameRow>(
      `SELECT * FROM active_games
       WHERE status IN ('active', 'paused')
       ORDER BY updated_at DESC
       LIMIT 1`,
    );
    return row ? mapActiveRow(row) : null;
  }

  async getActiveGameById(id: string): Promise<ActiveGameState | null> {
    const row = await this.db.getFirstAsync<ActiveGameRow>(
      'SELECT * FROM active_games WHERE id = ?',
      [id],
    );
    return row ? mapActiveRow(row) : null;
  }

  /**
   * Atomically persists the terminal active game state, appends an immutable
   * `completed_games` record, records `game_events`, and enqueues the durable
   * `sync_outbox` event (and XP event when won) inside ONE SQLite transaction.
   */
  async finalizeGame(params: {
    state: ActiveGameState;
    outcome: GameOutcome;
    resultEventId: string;
    xpEventId?: string;
    endedAt: string;
  }): Promise<CompletedGameSummary> {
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

    const syncPayload = {
      gameId: summary.id,
      puzzleId: summary.puzzleId,
      difficulty: summary.difficulty,
      outcome: summary.outcome,
      durationSeconds: summary.durationSeconds,
      mistakes: summary.mistakes,
      hintsUsed: summary.hintsUsed,
      isDailyChallenge: summary.isDailyChallenge ?? false,
      startedAt: summary.startedAt,
      endedAt: summary.endedAt,
    };

    await this.db.withTransactionAsync(async (tx) => {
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

      await tx.runAsync(
        `INSERT OR IGNORE INTO sync_outbox (event_id, event_type, schema_version, payload_json, created_at, status)
         VALUES (?, ?, 1, ?, ?, 'pending')`,
        [resultEventId, 'game_completed', JSON.stringify(syncPayload), endedAt],
      );

      if (outcome === 'completed' && xpEventId) {
        const xp = calculateGameXp(summary);
        if (xp > 0) {
          await tx.runAsync(
            `INSERT OR IGNORE INTO sync_outbox (event_id, event_type, schema_version, payload_json, created_at, status)
             VALUES (?, ?, 1, ?, ?, 'pending')`,
            [
              xpEventId,
              'xp_earned',
              JSON.stringify({ gameId: summary.id, amount: xp, difficulty: summary.difficulty }),
              endedAt,
            ],
          );
        }
      }
    });

    return summary;
  }

  async listCompletedGames(limit = 500): Promise<CompletedGameSummary[]> {
    const rows = await this.db.getAllAsync<CompletedGameRow>(
      'SELECT * FROM completed_games ORDER BY ended_at DESC LIMIT ?',
      [limit],
    );
    return rows.map(mapCompletedRow);
  }

  async clearAllLocalGameData(): Promise<void> {
    await this.db.withTransactionAsync(async (tx) => {
      await tx.runAsync('DELETE FROM game_events');
      await tx.runAsync('DELETE FROM active_games');
      await tx.runAsync('DELETE FROM completed_games');
      await tx.runAsync('DELETE FROM achievements_cache');
      await tx.runAsync('DELETE FROM statistics_cache');
      await tx.runAsync('DELETE FROM hint_usage_events');
      await tx.runAsync('DELETE FROM sync_outbox');
    });
  }
}
