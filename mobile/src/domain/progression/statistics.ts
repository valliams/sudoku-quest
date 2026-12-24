import type { CompletedGameSummary } from './xp';
import type { Difficulty } from '../sudoku/types';
import { DIFFICULTIES } from '../sudoku/types';

export interface DifficultyStats {
  difficulty: Difficulty;
  played: number;
  completed: number;
  failed: number;
  abandoned: number;
  winRate: number;
  bestTimeSeconds: number | null;
  averageTimeSeconds: number | null;
  totalMistakes: number;
  totalHintsUsed: number;
}

export interface PlayerStatistics {
  gamesStarted: number;
  gamesCompleted: number;
  gamesFailed: number;
  gamesAbandoned: number;
  winRate: number;
  currentStreak: number;
  longestStreak: number;
  totalPlaySeconds: number;
  totalMistakes: number;
  totalHintsUsed: number;
  flawlessWins: number;
  noHintWins: number;
  totalXp: number;
  byDifficulty: Record<Difficulty, DifficultyStats>;
}

export function computeStreaks(records: readonly CompletedGameSummary[], todayUtc: string): {
  currentStreak: number;
  longestStreak: number;
} {
  const winDays = new Set<string>();
  for (const r of records) {
    if (r.outcome === 'completed') {
      winDays.add(r.endedAt.slice(0, 10));
    }
  }
  if (winDays.size === 0) return { currentStreak: 0, longestStreak: 0 };

  const sortedDays = Array.from(winDays).sort();
  let longest = 1;
  let run = 1;

  for (let i = 1; i < sortedDays.length; i++) {
    const prevMs = Date.parse(`${sortedDays[i - 1]}T00:00:00Z`);
    const currMs = Date.parse(`${sortedDays[i]}T00:00:00Z`);
    const diffDays = Math.round((currMs - prevMs) / 86_400_000);
    if (diffDays === 1) {
      run++;
      if (run > longest) longest = run;
    } else if (diffDays > 1) {
      run = 1;
    }
  }

  const todayMs = Date.parse(`${todayUtc}T00:00:00Z`);
  const yesterdayStr = new Date(todayMs - 86_400_000).toISOString().slice(0, 10);

  let current = 0;
  let cursorStr = winDays.has(todayUtc)
    ? todayUtc
    : winDays.has(yesterdayStr)
      ? yesterdayStr
      : null;

  while (cursorStr && winDays.has(cursorStr)) {
    current++;
    const prevMs = Date.parse(`${cursorStr}T00:00:00Z`) - 86_400_000;
    cursorStr = new Date(prevMs).toISOString().slice(0, 10);
  }

  return { currentStreak: current, longestStreak: longest };
}

import { calculateGameXp } from './xp';

export function deriveStatistics(
  records: readonly CompletedGameSummary[],
  todayUtc: string = new Date().toISOString().slice(0, 10),
): PlayerStatistics {
  const byDifficulty = {} as Record<Difficulty, DifficultyStats>;
  for (const d of DIFFICULTIES) {
    byDifficulty[d] = {
      difficulty: d,
      played: 0,
      completed: 0,
      failed: 0,
      abandoned: 0,
      winRate: 0,
      bestTimeSeconds: null,
      averageTimeSeconds: null,
      totalMistakes: 0,
      totalHintsUsed: 0,
    };
  }

  const timeSums: Record<Difficulty, number> = {
    easy: 0,
    medium: 0,
    hard: 0,
    expert: 0,
    master: 0,
  };

  let gamesCompleted = 0;
  let gamesFailed = 0;
  let gamesAbandoned = 0;
  let totalPlaySeconds = 0;
  let totalMistakes = 0;
  let totalHintsUsed = 0;
  let flawlessWins = 0;
  let noHintWins = 0;
  let totalXp = 0;

  for (const r of records) {
    const bucket = byDifficulty[r.difficulty];
    bucket.played++;
    bucket.totalMistakes += r.mistakes;
    bucket.totalHintsUsed += r.hintsUsed;
    totalPlaySeconds += r.durationSeconds;
    totalMistakes += r.mistakes;
    totalHintsUsed += r.hintsUsed;

    if (r.outcome === 'completed') {
      gamesCompleted++;
      bucket.completed++;
      timeSums[r.difficulty] += r.durationSeconds;
      if (bucket.bestTimeSeconds === null || r.durationSeconds < bucket.bestTimeSeconds) {
        bucket.bestTimeSeconds = r.durationSeconds;
      }
      if (r.mistakes === 0) flawlessWins++;
      if (r.hintsUsed === 0) noHintWins++;
      totalXp += calculateGameXp(r);
    } else if (r.outcome === 'failed') {
      gamesFailed++;
      bucket.failed++;
    } else {
      gamesAbandoned++;
      bucket.abandoned++;
    }
  }

  for (const d of DIFFICULTIES) {
    const bucket = byDifficulty[d];
    bucket.winRate = bucket.played > 0 ? bucket.completed / bucket.played : 0;
    bucket.averageTimeSeconds =
      bucket.completed > 0 ? Math.round(timeSums[d] / bucket.completed) : null;
  }

  const gamesStarted = records.length;
  const streaks = computeStreaks(records, todayUtc);

  return {
    gamesStarted,
    gamesCompleted,
    gamesFailed,
    gamesAbandoned,
    winRate: gamesStarted > 0 ? gamesCompleted / gamesStarted : 0,
    currentStreak: streaks.currentStreak,
    longestStreak: streaks.longestStreak,
    totalPlaySeconds,
    totalMistakes,
    totalHintsUsed,
    flawlessWins,
    noHintWins,
    totalXp,
    byDifficulty,
  };
}
