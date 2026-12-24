import type { CellValue, Difficulty, Digit, Grid, HintStep, NotesGrid } from '../sudoku/types';

export const MAX_LIVES = 3;

export type GameStatus = 'active' | 'paused' | 'completed' | 'failed' | 'abandoned';
export type GameOutcome = 'completed' | 'failed' | 'abandoned';
export type HintSource = 'daily_free' | 'rewarded';

/** One cell touched by a move. Only touched cells are stored, so autosaves stay small. */
export interface CellChange {
  index: number;
  before: { value: CellValue; notes: Digit[] };
  after: { value: CellValue; notes: Digit[] };
}

export interface UndoEntry {
  changes: CellChange[];
  /** True when the entry placed an incorrect digit (undo must NOT reverse mistakes or lives). */
  wasMistake: boolean;
}

export interface ActiveGameState {
  id: string;
  puzzleId: string;
  difficulty: Difficulty;
  puzzle: Grid;
  solution: Grid;
  board: Grid;
  notes: NotesGrid;
  mistakes: number;
  livesRemaining: number;
  hintsUsed: number;
  elapsedSeconds: number;
  status: GameStatus;
  generatorVersion: string;
  seed: string;
  isDailyChallenge: boolean;
  dailyDate: string | null;
  startedAt: string;
  updatedAt: string;
  undoStack: UndoEntry[];
  redoStack: UndoEntry[];
  /** Indices locked by correct hint placement (treated as immutable). */
  hintedIndices: number[];
}

export interface GameSettingsFlags {
  autoCleanNotes: boolean;
}

export interface MoveResult {
  state: ActiveGameState;
  changed: boolean;
  isMistake: boolean;
  outcome: GameOutcome | null;
  reason?: string;
}

export interface HintApplicationResult {
  state: ActiveGameState;
  hint: HintStep;
  outcome: GameOutcome | null;
}

export interface HintEntitlementSnapshot {
  entitlementDate: string;
  freeHintAvailable: boolean;
  serverTime: string;
  nextResetAt: string;
  fetchedAt: string;
  cacheExpiresAt: string;
  policy: string;
  signatureOrIntegrityToken: string | null;
}

export interface PendingHintConsumption {
  usageEventId: string;
  gameId: string;
  source: HintSource;
  entitlementDate: string | null;
  rewardCreditId: string | null;
  consumedAt: string;
}

export type HintGateStatus =
  | 'free_available'
  | 'ad_required'
  | 'ad_loading'
  | 'ad_showing'
  | 'pending_verification'
  | 'reward_available'
  | 'unavailable'
  | 'error';

export interface HintGateState {
  status: HintGateStatus;
  entitlementDate: string | null;
  nextResetAt: string | null;
  rewardSessionId: string | null;
  rewardCreditId: string | null;
  availableCredits: number;
  message: string | null;
}

export type HintGateEvent =
  | { type: 'SYNC_FREE_AVAILABLE'; entitlementDate: string; nextResetAt: string; availableCredits: number }
  | { type: 'SYNC_FREE_USED'; entitlementDate: string; nextResetAt: string; availableCredits: number; rewardCreditId?: string | null }
  | { type: 'FREE_HINT_APPLIED'; availableCredits: number; rewardCreditId?: string | null }
  | { type: 'AD_LOAD_STARTED' }
  | { type: 'AD_SHOW_STARTED'; rewardSessionId: string }
  | { type: 'AD_CLIENT_EARNED_UX_ONLY' }
  | { type: 'AD_CLOSED_EARLY' }
  | { type: 'AD_NO_FILL'; message?: string }
  | { type: 'AD_ERROR'; message: string }
  | { type: 'SSV_VERIFIED'; rewardCreditId: string; availableCredits: number }
  | { type: 'SSV_REJECTED_OR_EXPIRED'; message: string }
  | { type: 'REWARD_HINT_APPLIED'; availableCredits: number; nextRewardCreditId: string | null }
  | { type: 'RESET_ERROR' };
