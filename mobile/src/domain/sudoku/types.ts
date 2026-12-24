export type Digit = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
export type CellValue = 0 | Digit;
export type Difficulty = 'easy' | 'medium' | 'hard' | 'expert' | 'master';

/**
 * Flat 81-length grid stored in row-major order: index = row * 9 + col.
 * 0 denotes an empty cell.
 */
export type Grid = CellValue[];

/**
 * 81-length array of sorted candidate digits for each cell (used for player notes).
 */
export type NotesGrid = Digit[][];

export interface Coordinate {
  row: number; // 0..8
  col: number; // 0..8
}

export interface ConflictInfo {
  index: number;
  peers: number[];
}

export type TechniqueName =
  | 'naked_single'
  | 'hidden_single'
  | 'pointing_pair'
  | 'naked_pair'
  | 'hidden_pair'
  | 'solution_cell';

export interface HintStep {
  technique: TechniqueName;
  title: string;
  explanation: string;
  targetIndex: number;
  targetRow: number;
  targetCol: number;
  digit: Digit;
  /** Optional peer cell indices that explain the deduction (for visual highlighting). */
  highlightIndices: number[];
}

export interface TechniqueStats {
  nakedSingles: number;
  hiddenSingles: number;
  pointingPairs: number;
  nakedPairs: number;
  hiddenPairs: number;
  requiredBacktracking: boolean;
  score: number;
  maxTechniqueLevel: number;
  solvedLogically: boolean;
}

export interface GeneratedPuzzle {
  puzzleId: string;
  difficulty: Difficulty;
  seed: string;
  generatorVersion: string;
  clues: number;
  puzzle: Grid;
  solution: Grid;
  stats: TechniqueStats;
}

export class SudokuEngineError extends Error {
  public readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'SudokuEngineError';
    this.code = code;
  }
}

export const GRID_SIZE = 9;
export const BOX_SIZE = 3;
export const CELL_COUNT = 81;
export const ALL_DIGITS: readonly Digit[] = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
export const DIFFICULTIES: readonly Difficulty[] = [
  'easy',
  'medium',
  'hard',
  'expert',
  'master',
] as const;
export const GENERATOR_VERSION = 'v1';
