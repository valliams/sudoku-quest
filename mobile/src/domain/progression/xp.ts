import type { Difficulty } from '../sudoku/types';
import type { GameOutcome } from '../gameplay/types';

export interface CompletedGameSummary {
  id: string;
  puzzleId: string;
  difficulty: Difficulty;
  outcome: GameOutcome;
  durationSeconds: number;
  mistakes: number;
  hintsUsed: number;
  startedAt: string;
  endedAt: string;
  resultEventId: string;
  isDailyChallenge?: boolean;
}

export const BASE_XP_BY_DIFFICULTY: Record<Difficulty, number> = {
  easy: 50,
  medium: 100,
  hard: 175,
  expert: 275,
  master: 400,
};

export const FLAWLESS_BONUS_XP = 35;
export const NO_HINT_BONUS_XP = 25;
export const DAILY_CHALLENGE_BONUS_XP = 50;

export function calculateGameXp(record: Pick<CompletedGameSummary, 'difficulty' | 'outcome' | 'mistakes' | 'hintsUsed' | 'isDailyChallenge'>): number {
  if (record.outcome !== 'completed') return 0;
  let xp = BASE_XP_BY_DIFFICULTY[record.difficulty];
  if (record.mistakes === 0) xp += FLAWLESS_BONUS_XP;
  if (record.hintsUsed === 0) xp += NO_HINT_BONUS_XP;
  if (record.isDailyChallenge) xp += DAILY_CHALLENGE_BONUS_XP;
  return xp;
}

/**
 * Total cumulative XP required to reach `level` (level 1 starts at 0 XP).
 * Formula: 100 * (level - 1)^2 + 100 * (level - 1) -> smooth early ramp.
 */
export function xpForLevel(level: number): number {
  if (level <= 1) return 0;
  const n = level - 1;
  return 100 * n * n + 100 * n;
}

export interface LevelProgress {
  level: number;
  totalXp: number;
  currentLevelXp: number;
  nextLevelXp: number;
  progressRatio: number;
}

export function computeLevelProgress(totalXp: number): LevelProgress {
  const safeXp = Math.max(0, Math.floor(totalXp));
  let level = 1;
  while (xpForLevel(level + 1) <= safeXp) {
    level++;
  }
  const base = xpForLevel(level);
  const next = xpForLevel(level + 1);
  const span = Math.max(1, next - base);
  return {
    level,
    totalXp: safeXp,
    currentLevelXp: safeXp - base,
    nextLevelXp: span,
    progressRatio: Math.min(1, Math.max(0, (safeXp - base) / span)),
  };
}
