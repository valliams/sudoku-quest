import {
  ALL_DIGITS,
  BOX_SIZE,
  CELL_COUNT,
  type CellValue,
  type Digit,
  type Grid,
  type NotesGrid,
  GRID_SIZE,
  SudokuEngineError,
} from './types';

export const FULL_MASK = 0b1111111110; // bits 1..9

export function digitBit(digit: Digit): number {
  return 1 << digit;
}

export function popcount(mask: number): number {
  let m = mask;
  let count = 0;
  while (m !== 0) {
    m &= m - 1;
    count++;
  }
  return count;
}

export function maskToDigits(mask: number): Digit[] {
  const digits: Digit[] = [];
  for (const d of ALL_DIGITS) {
    if ((mask & (1 << d)) !== 0) {
      digits.push(d);
    }
  }
  return digits;
}

export function firstDigitInMask(mask: number): Digit {
  for (const d of ALL_DIGITS) {
    if ((mask & (1 << d)) !== 0) {
      return d;
    }
  }
  throw new SudokuEngineError('EMPTY_MASK', 'No digits available in candidate mask.');
}

export function rowOf(index: number): number {
  return Math.floor(index / GRID_SIZE);
}

export function colOf(index: number): number {
  return index % GRID_SIZE;
}

export function boxOf(index: number): number {
  return Math.floor(rowOf(index) / BOX_SIZE) * BOX_SIZE + Math.floor(colOf(index) / BOX_SIZE);
}

export function indexOf(row: number, col: number): number {
  return row * GRID_SIZE + col;
}

export const ROW_UNITS: readonly (readonly number[])[] = Array.from({ length: GRID_SIZE }, (_, r) =>
  Array.from({ length: GRID_SIZE }, (__, c) => indexOf(r, c)),
);

export const COL_UNITS: readonly (readonly number[])[] = Array.from({ length: GRID_SIZE }, (_, c) =>
  Array.from({ length: GRID_SIZE }, (__, r) => indexOf(r, c)),
);

export const BOX_UNITS: readonly (readonly number[])[] = Array.from({ length: GRID_SIZE }, (_, b) => {
  const startRow = Math.floor(b / BOX_SIZE) * BOX_SIZE;
  const startCol = (b % BOX_SIZE) * BOX_SIZE;
  const cells: number[] = [];
  for (let r = startRow; r < startRow + BOX_SIZE; r++) {
    for (let c = startCol; c < startCol + BOX_SIZE; c++) {
      cells.push(indexOf(r, c));
    }
  }
  return cells;
});

export const ALL_UNITS: readonly (readonly number[])[] = [
  ...ROW_UNITS,
  ...COL_UNITS,
  ...BOX_UNITS,
];

export const PEERS: readonly (readonly number[])[] = Array.from({ length: CELL_COUNT }, (_, idx) => {
  const set = new Set<number>();
  for (const i of ROW_UNITS[rowOf(idx)]!) set.add(i);
  for (const i of COL_UNITS[colOf(idx)]!) set.add(i);
  for (const i of BOX_UNITS[boxOf(idx)]!) set.add(i);
  set.delete(idx);
  return Array.from(set);
});

export function createEmptyGrid(): Grid {
  return Array.from({ length: CELL_COUNT }, () => 0 as CellValue);
}

export function createEmptyNotes(): NotesGrid {
  return Array.from({ length: CELL_COUNT }, () => [] as Digit[]);
}

export function cloneGrid(grid: readonly CellValue[]): Grid {
  return grid.slice();
}

export function cloneNotes(notes: readonly (readonly Digit[])[]): NotesGrid {
  return notes.map((cellNotes) => cellNotes.slice());
}

export function countClues(grid: readonly CellValue[]): number {
  let count = 0;
  for (let i = 0; i < CELL_COUNT; i++) {
    if (grid[i] !== 0) count++;
  }
  return count;
}

export function isCellValue(value: number): value is CellValue {
  return Number.isInteger(value) && value >= 0 && value <= 9;
}

export function assertValidGridShape(grid: readonly CellValue[]): void {
  if (grid.length !== CELL_COUNT) {
    throw new SudokuEngineError('INVALID_GRID_LENGTH', `Expected ${CELL_COUNT} cells, got ${grid.length}.`);
  }
  for (let i = 0; i < CELL_COUNT; i++) {
    const val = grid[i]!;
    if (!isCellValue(val)) {
      throw new SudokuEngineError('INVALID_CELL_VALUE', `Invalid value ${val} at index ${i}.`);
    }
  }
}

/**
 * Checks that no two non-zero cells in the same row, column, or box share a digit.
 */
export function isGridConsistent(grid: readonly CellValue[]): boolean {
  if (grid.length !== CELL_COUNT) return false;
  for (const unit of ALL_UNITS) {
    let seen = 0;
    for (const idx of unit) {
      const v = grid[idx]!;
      if (v === 0) continue;
      if (!isCellValue(v)) return false;
      const bit = 1 << v;
      if ((seen & bit) !== 0) return false;
      seen |= bit;
    }
  }
  return true;
}

/**
 * Checks whether a grid is completely filled and obeys all Sudoku rules.
 */
export function isSolvedGrid(grid: readonly CellValue[]): boolean {
  if (grid.length !== CELL_COUNT) return false;
  for (const unit of ALL_UNITS) {
    let seen = 0;
    for (const idx of unit) {
      const v = grid[idx]!;
      if (v < 1 || v > 9) return false;
      const bit = 1 << v;
      if ((seen & bit) !== 0) return false;
      seen |= bit;
    }
    if (seen !== FULL_MASK) return false;
  }
  return true;
}

/**
 * Computes candidate bitmasks for every empty cell (0 for filled cells).
 */
export function computeCandidateMasks(grid: readonly CellValue[]): number[] {
  const rowMask = new Int32Array(GRID_SIZE);
  const colMask = new Int32Array(GRID_SIZE);
  const boxMask = new Int32Array(GRID_SIZE);

  for (let i = 0; i < CELL_COUNT; i++) {
    const v = grid[i]!;
    if (v === 0) continue;
    const bit = 1 << v;
    rowMask[rowOf(i)]! |= bit;
    colMask[colOf(i)]! |= bit;
    boxMask[boxOf(i)]! |= bit;
  }

  const masks = new Array<number>(CELL_COUNT).fill(0);
  for (let i = 0; i < CELL_COUNT; i++) {
    if (grid[i] !== 0) continue;
    const used = rowMask[rowOf(i)]! | colMask[colOf(i)]! | boxMask[boxOf(i)]!;
    masks[i] = FULL_MASK & ~used;
  }
  return masks;
}

/**
 * Returns the set of cell indices that conflict with another identical non-zero digit
 * in the same row, column, or 3×3 box.
 */
export function findConflictIndices(grid: readonly CellValue[]): Set<number> {
  const conflicts = new Set<number>();
  for (const unit of ALL_UNITS) {
    const byDigit = new Map<Digit, number[]>();
    for (const idx of unit) {
      const v = grid[idx]!;
      if (v === 0) continue;
      const list = byDigit.get(v);
      if (list) {
        list.push(idx);
      } else {
        byDigit.set(v, [idx]);
      }
    }
    for (const list of byDigit.values()) {
      if (list.length > 1) {
        for (const idx of list) conflicts.add(idx);
      }
    }
  }
  return conflicts;
}

/**
 * Removes a placed digit from notes in all peer cells (row, column, 3×3 box).
 */
export function cleanPeerNotes(
  notes: readonly (readonly Digit[])[],
  targetIndex: number,
  digit: Digit,
): NotesGrid {
  const next = cloneNotes(notes);
  next[targetIndex] = [];
  for (const peerIdx of PEERS[targetIndex]!) {
    const peerNotes = next[peerIdx]!;
    if (peerNotes.includes(digit)) {
      next[peerIdx] = peerNotes.filter((d) => d !== digit);
    }
  }
  return next;
}

export function gridToString(grid: readonly CellValue[]): string {
  assertValidGridShape(grid);
  return grid.join('');
}

export function parseGridString(raw: string): Grid {
  const cleaned = raw.trim().replace(/\./g, '0');
  if (cleaned.length !== CELL_COUNT || !/^[0-9]{81}$/.test(cleaned)) {
    throw new SudokuEngineError('INVALID_GRID_STRING', 'Grid string must contain exactly 81 digits (0-9 or .).');
  }
  return Array.from(cleaned, (ch) => Number(ch) as CellValue);
}
