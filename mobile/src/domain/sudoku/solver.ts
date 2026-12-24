import {
  ALL_DIGITS,
  BOX_SIZE,
  CELL_COUNT,
  type CellValue,
  type Digit,
  type Grid,
  GRID_SIZE,
  SudokuEngineError,
} from './types';
import {
  assertValidGridShape,
  boxOf,
  cloneGrid,
  colOf,
  FULL_MASK,
  isGridConsistent,
  popcount,
  rowOf,
} from './grid';
import type { SeededRng } from './prng';

interface SolverState {
  board: Int8Array;
  rowMask: Int32Array;
  colMask: Int32Array;
  boxMask: Int32Array;
}

function initState(grid: readonly CellValue[]): SolverState | null {
  const board = new Int8Array(CELL_COUNT);
  const rowMask = new Int32Array(GRID_SIZE);
  const colMask = new Int32Array(GRID_SIZE);
  const boxMask = new Int32Array(GRID_SIZE);

  for (let i = 0; i < CELL_COUNT; i++) {
    const v = grid[i]!;
    board[i] = v;
    if (v === 0) continue;
    const bit = 1 << v;
    const r = rowOf(i);
    const c = colOf(i);
    const b = boxOf(i);
    if ((rowMask[r]! & bit) !== 0 || (colMask[c]! & bit) !== 0 || (boxMask[b]! & bit) !== 0) {
      return null;
    }
    rowMask[r]! |= bit;
    colMask[c]! |= bit;
    boxMask[b]! |= bit;
  }

  return { board, rowMask, colMask, boxMask };
}

function selectBestEmptyCell(state: SolverState): { index: number; mask: number } | null {
  let bestIndex = -1;
  let bestMask = 0;
  let bestCount = 10;

  for (let i = 0; i < CELL_COUNT; i++) {
    if (state.board[i] !== 0) continue;
    const r = Math.floor(i / GRID_SIZE);
    const c = i % GRID_SIZE;
    const b = Math.floor(r / BOX_SIZE) * BOX_SIZE + Math.floor(c / BOX_SIZE);
    const mask = FULL_MASK & ~(state.rowMask[r]! | state.colMask[c]! | state.boxMask[b]!);
    const count = popcount(mask);
    if (count === 0) {
      return { index: i, mask: 0 };
    }
    if (count < bestCount) {
      bestCount = count;
      bestIndex = i;
      bestMask = mask;
      if (count === 1) break;
    }
  }

  return bestIndex === -1 ? null : { index: bestIndex, mask: bestMask };
}

/**
 * Counts valid solutions up to `limit` (default 2, for uniqueness checks).
 */
export function countSolutions(grid: readonly CellValue[], limit = 2): number {
  assertValidGridShape(grid);
  if (limit < 1) {
    throw new SudokuEngineError('INVALID_LIMIT', 'Solution count limit must be >= 1.');
  }

  const state = initState(grid);
  if (!state) return 0;

  let found = 0;

  const search = (): void => {
    if (found >= limit) return;

    const choice = selectBestEmptyCell(state);
    if (choice === null) {
      found++;
      return;
    }
    if (choice.mask === 0) {
      return;
    }

    const idx = choice.index;
    const r = Math.floor(idx / GRID_SIZE);
    const c = idx % GRID_SIZE;
    const b = Math.floor(r / BOX_SIZE) * BOX_SIZE + Math.floor(c / BOX_SIZE);

    for (const d of ALL_DIGITS) {
      const bit = 1 << d;
      if ((choice.mask & bit) === 0) continue;

      state.board[idx] = d;
      state.rowMask[r]! |= bit;
      state.colMask[c]! |= bit;
      state.boxMask[b]! |= bit;

      search();

      state.board[idx] = 0;
      state.rowMask[r]! &= ~bit;
      state.colMask[c]! &= ~bit;
      state.boxMask[b]! &= ~bit;

      if (found >= limit) return;
    }
  };

  search();
  return found;
}

/**
 * Returns one valid solution for the given grid, or null if unsolvable.
 * Optional `rng` randomizes digit order (used by the generator for full boards).
 */
export function solveGrid(grid: readonly CellValue[], rng?: SeededRng): Grid | null {
  assertValidGridShape(grid);
  if (!isGridConsistent(grid)) return null;

  const state = initState(grid);
  if (!state) return null;

  const search = (): boolean => {
    const choice = selectBestEmptyCell(state);
    if (choice === null) {
      return true;
    }
    if (choice.mask === 0) {
      return false;
    }

    const idx = choice.index;
    const r = Math.floor(idx / GRID_SIZE);
    const c = idx % GRID_SIZE;
    const b = Math.floor(r / BOX_SIZE) * BOX_SIZE + Math.floor(c / BOX_SIZE);

    const candidates: Digit[] = [];
    for (const d of ALL_DIGITS) {
      if ((choice.mask & (1 << d)) !== 0) candidates.push(d);
    }
    const order = rng ? rng.shuffle(candidates) : candidates;

    for (const d of order) {
      const bit = 1 << d;
      state.board[idx] = d;
      state.rowMask[r]! |= bit;
      state.colMask[c]! |= bit;
      state.boxMask[b]! |= bit;

      if (search()) return true;

      state.board[idx] = 0;
      state.rowMask[r]! &= ~bit;
      state.colMask[c]! &= ~bit;
      state.boxMask[b]! &= ~bit;
    }

    return false;
  };

  if (!search()) return null;

  const solved = cloneGrid(grid);
  for (let i = 0; i < CELL_COUNT; i++) {
    solved[i] = state.board[i] as CellValue;
  }
  return solved;
}

export function hasUniqueSolution(grid: readonly CellValue[]): boolean {
  return countSolutions(grid, 2) === 1;
}
