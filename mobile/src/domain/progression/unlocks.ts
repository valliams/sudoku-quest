import { DIFFICULTIES, type Difficulty } from '../sudoku/types';

/**
 * Player level at which each difficulty opens up. Levels come from the game history, so locks
 * need no storage of their own. Daily challenges are exempt: everyone gets the same puzzle.
 */
export const UNLOCK_LEVEL_BY_DIFFICULTY: Record<Difficulty, number> = {
  easy: 1,
  medium: 3,
  hard: 5,
  expert: 9,
  master: 15,
};

export function isDifficultyUnlocked(difficulty: Difficulty, level: number): boolean {
  return level >= UNLOCK_LEVEL_BY_DIFFICULTY[difficulty];
}

/** `wanted` if it is unlocked, otherwise the hardest unlocked difficulty below it. */
export function resolvePlayableDifficulty(wanted: Difficulty, level: number): Difficulty {
  const candidates = DIFFICULTIES.slice(0, DIFFICULTIES.indexOf(wanted) + 1);
  return candidates.reverse().find((d) => isDifficultyUnlocked(d, level)) ?? 'easy';
}

/** Difficulties that opened up when the player went from `fromLevel` to `toLevel`. */
export function difficultiesUnlockedBetween(fromLevel: number, toLevel: number): Difficulty[] {
  return DIFFICULTIES.filter(
    (d) => !isDifficultyUnlocked(d, fromLevel) && isDifficultyUnlocked(d, toLevel),
  );
}
