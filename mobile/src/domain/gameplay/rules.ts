import {
  cleanPeerNotes,
  cloneGrid,
  cloneNotes,
  createEmptyNotes,
  isSolvedGrid,
} from '../sudoku/grid';
import { findNextHint } from '../sudoku/techniques';
import {
  CELL_COUNT,
  type Digit,
  type GeneratedPuzzle,
  type Grid,
  type HintStep,
  type NotesGrid,
} from '../sudoku/types';
import {
  type ActiveGameState,
  type CellChange,
  type GameSettingsFlags,
  type HintApplicationResult,
  MAX_LIVES,
  type MoveResult,
  type UndoEntry,
} from './types';

export interface CreateGameOptions {
  id: string;
  generated: GeneratedPuzzle;
  nowIso: string;
  isDailyChallenge?: boolean;
  dailyDate?: string | null;
}

export function createGameSession(options: CreateGameOptions): ActiveGameState {
  const { id, generated, nowIso, isDailyChallenge = false, dailyDate = null } = options;
  return {
    id,
    puzzleId: generated.puzzleId,
    difficulty: generated.difficulty,
    puzzle: cloneGrid(generated.puzzle),
    solution: cloneGrid(generated.solution),
    board: cloneGrid(generated.puzzle),
    notes: createEmptyNotes(),
    mistakes: 0,
    livesRemaining: MAX_LIVES,
    hintsUsed: 0,
    elapsedSeconds: 0,
    status: 'active',
    generatorVersion: generated.generatorVersion,
    seed: generated.seed,
    isDailyChallenge,
    dailyDate,
    startedAt: nowIso,
    updatedAt: nowIso,
    undoStack: [],
    redoStack: [],
    hintedIndices: [],
  };
}

function diffCells(
  state: ActiveGameState,
  nextBoard: Grid,
  nextNotes: NotesGrid,
): CellChange[] {
  const changes: CellChange[] = [];
  for (let i = 0; i < CELL_COUNT; i++) {
    const beforeNotes = state.notes[i]!;
    const afterNotes = nextNotes[i]!;
    const sameNotes =
      beforeNotes.length === afterNotes.length && beforeNotes.every((d, n) => d === afterNotes[n]);
    if (state.board[i] === nextBoard[i] && sameNotes) continue;
    changes.push({
      index: i,
      before: { value: state.board[i]!, notes: beforeNotes.slice() },
      after: { value: nextBoard[i]!, notes: afterNotes.slice() },
    });
  }
  return changes;
}

function applyChanges(
  state: ActiveGameState,
  entry: UndoEntry,
  side: 'before' | 'after',
): { board: Grid; notes: NotesGrid } {
  const board = cloneGrid(state.board);
  const notes = cloneNotes(state.notes);
  for (const change of entry.changes) {
    board[change.index] = change[side].value;
    notes[change.index] = change[side].notes.slice();
  }
  return { board, notes };
}

export function isCellEditable(state: ActiveGameState, index: number): boolean {
  if (state.status !== 'active') return false;
  if (index < 0 || index >= CELL_COUNT) return false;
  if (state.puzzle[index] !== 0) return false;
  if (state.hintedIndices.includes(index)) return false;
  return true;
}

export function commitDigit(
  state: ActiveGameState,
  index: number,
  digit: Digit,
  settings: GameSettingsFlags,
  nowIso: string,
): MoveResult {
  if (!isCellEditable(state, index)) {
    return {
      state,
      changed: false,
      isMistake: false,
      outcome: null,
      reason: 'Cell is not editable or game is not active.',
    };
  }

  if (state.board[index] === digit) {
    return { state, changed: false, isMistake: false, outcome: null };
  }


  const nextBoard = cloneGrid(state.board);
  nextBoard[index] = digit;

  const isCorrect = state.solution[index] === digit;
  const nextNotes =
    isCorrect && settings.autoCleanNotes
      ? cleanPeerNotes(state.notes, index, digit)
      : (() => {
          const cloned = cloneNotes(state.notes);
          cloned[index] = [];
          return cloned;
        })();

  const isMistake = !isCorrect;
  const nextMistakes = isMistake ? state.mistakes + 1 : state.mistakes;
  const nextLives = isMistake ? Math.max(0, state.livesRemaining - 1) : state.livesRemaining;

  let nextStatus = state.status;
  let outcome: 'completed' | 'failed' | null = null;

  if (nextLives === 0) {
    nextStatus = 'failed';
    outcome = 'failed';
  } else if (isCorrect && isSolvedGrid(nextBoard)) {
    nextStatus = 'completed';
    outcome = 'completed';
  }

  const entry: UndoEntry = {
    changes: diffCells(state, nextBoard, nextNotes),
    wasMistake: isMistake,
  };

  return {
    state: {
      ...state,
      board: nextBoard,
      notes: nextNotes,
      mistakes: nextMistakes,
      livesRemaining: nextLives,
      status: nextStatus,
      updatedAt: nowIso,
      undoStack: [...state.undoStack, entry],
      redoStack: [],
    },
    changed: true,
    isMistake,
    outcome,
  };
}

export function toggleNote(
  state: ActiveGameState,
  index: number,
  digit: Digit,
  nowIso: string,
): MoveResult {
  if (!isCellEditable(state, index)) {
    return { state, changed: false, isMistake: false, outcome: null };
  }
  if (state.board[index] !== 0) {
    return { state, changed: false, isMistake: false, outcome: null, reason: 'Clear cell before adding notes.' };
  }

  const nextNotes = cloneNotes(state.notes);
  const existing = nextNotes[index]!;
  const updated = existing.includes(digit)
    ? existing.filter((d) => d !== digit)
    : [...existing, digit].sort((a, b) => a - b);
  nextNotes[index] = updated;

  const entry: UndoEntry = {
    changes: diffCells(state, state.board, nextNotes),
    wasMistake: false,
  };

  return {
    state: {
      ...state,
      notes: nextNotes,
      updatedAt: nowIso,
      undoStack: [...state.undoStack, entry],
      redoStack: [],
    },
    changed: true,
    isMistake: false,
    outcome: null,
  };
}

export function eraseCell(state: ActiveGameState, index: number, nowIso: string): MoveResult {
  if (!isCellEditable(state, index)) {
    return { state, changed: false, isMistake: false, outcome: null };
  }

  const hasValue = state.board[index] !== 0;
  const hasNotes = state.notes[index]!.length > 0;
  if (!hasValue && !hasNotes) {
    return { state, changed: false, isMistake: false, outcome: null };
  }

  const nextBoard = cloneGrid(state.board);
  const nextNotes = cloneNotes(state.notes);

  if (hasValue) {
    nextBoard[index] = 0;
  } else {
    nextNotes[index] = [];
  }

  const entry: UndoEntry = {
    changes: diffCells(state, nextBoard, nextNotes),
    wasMistake: false,
  };

  return {
    state: {
      ...state,
      board: nextBoard,
      notes: nextNotes,
      updatedAt: nowIso,
      undoStack: [...state.undoStack, entry],
      redoStack: [],
    },
    changed: true,
    isMistake: false,
    outcome: null,
  };
}

/**
 * Undo strictly restores board/notes for the previous entry (applying a hint clears the stack).
 * CRITICAL INVARIANT: mistakes and livesRemaining are NEVER reversed by undo!
 */
export function undoMove(state: ActiveGameState, nowIso: string): ActiveGameState {
  if (state.status !== 'active' || state.undoStack.length === 0) {
    return state;
  }

  const nextUndo = state.undoStack.slice();
  const entry = nextUndo.pop()!;

  return {
    ...state,
    ...applyChanges(state, entry, 'before'),
    // Explicitly preserve mistakes and livesRemaining!
    mistakes: state.mistakes,
    livesRemaining: state.livesRemaining,
    updatedAt: nowIso,
    undoStack: nextUndo,
    redoStack: [...state.redoStack, entry],
  };
}

export function redoMove(state: ActiveGameState, nowIso: string): ActiveGameState {
  if (state.status !== 'active' || state.redoStack.length === 0) {
    return state;
  }

  const nextRedo = state.redoStack.slice();
  const entry = nextRedo.pop()!;

  return {
    ...state,
    ...applyChanges(state, entry, 'after'),
    mistakes: state.mistakes,
    livesRemaining: state.livesRemaining,
    updatedAt: nowIso,
    undoStack: [...state.undoStack, entry],
    redoStack: nextRedo,
  };
}

export function previewNextHint(state: ActiveGameState): HintStep {
  return findNextHint(state.board, state.solution);
}

/**
 * Separate domain command: applies a hint deterministically and increments hintsUsed.
 * Only call this when the player confirms applying a hint AND an entitlement/credit is consumed.
 */
export function applyHintToGame(
  state: ActiveGameState,
  hint: HintStep,
  settings: GameSettingsFlags,
  nowIso: string,
): HintApplicationResult {
  if (state.status !== 'active') {
    throw new Error('Cannot apply a hint to a non-active game.');
  }

  const nextBoard = cloneGrid(state.board);
  nextBoard[hint.targetIndex] = hint.digit;

  const nextNotes = settings.autoCleanNotes
    ? cleanPeerNotes(state.notes, hint.targetIndex, hint.digit)
    : (() => {
        const cloned = cloneNotes(state.notes);
        cloned[hint.targetIndex] = [];
        return cloned;
      })();

  const hintedIndices = state.hintedIndices.includes(hint.targetIndex)
    ? state.hintedIndices
    : [...state.hintedIndices, hint.targetIndex];

  const solved = isSolvedGrid(nextBoard);
  const nextStatus = solved ? 'completed' : 'active';
  const outcome: 'completed' | null = solved ? 'completed' : null;

  return {
    state: {
      ...state,
      board: nextBoard,
      notes: nextNotes,
      hintsUsed: state.hintsUsed + 1,
      hintedIndices,
      status: nextStatus,
      updatedAt: nowIso,
      // Applying a hint clears redo stack and is intentionally non-undoable.
      undoStack: [],
      redoStack: [],
    },
    hint,
    outcome,
  };
}

/** True once the player has done anything worth recording (used to skip empty abandoned runs). */
export function hasPlayerProgress(state: ActiveGameState): boolean {
  return (
    state.mistakes > 0 ||
    state.hintsUsed > 0 ||
    state.board.some((value, i) => value !== state.puzzle[i]) ||
    state.notes.some((cell) => cell.length > 0)
  );
}

export function pauseGame(state: ActiveGameState, nowIso: string): ActiveGameState {
  if (state.status !== 'active') return state;
  return { ...state, status: 'paused', updatedAt: nowIso };
}

export function resumeGame(state: ActiveGameState, nowIso: string): ActiveGameState {
  if (state.status !== 'paused') return state;
  return { ...state, status: 'active', updatedAt: nowIso };
}

export function abandonGame(state: ActiveGameState, nowIso: string): ActiveGameState {
  if (state.status === 'completed' || state.status === 'failed' || state.status === 'abandoned') {
    return state;
  }
  return { ...state, status: 'abandoned', updatedAt: nowIso };
}

export function tickTimer(state: ActiveGameState, deltaSeconds = 1): ActiveGameState {
  if (state.status !== 'active' || deltaSeconds <= 0) return state;
  return {
    ...state,
    elapsedSeconds: state.elapsedSeconds + deltaSeconds,
  };
}
