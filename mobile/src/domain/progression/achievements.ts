import type { PlayerStatistics } from './statistics';

export interface AchievementDefinition {
  id: string;
  title: string;
  description: string;
  check: (stats: PlayerStatistics) => boolean;
}

export const ACHIEVEMENT_CATALOG: readonly AchievementDefinition[] = [
  {
    id: 'first_victory',
    title: 'First Victory',
    description: 'Complete your first Sudoku puzzle.',
    check: (s) => s.gamesCompleted >= 1,
  },
  {
    id: 'flawless_solve',
    title: 'Flawless Solve',
    description: 'Complete a puzzle with zero mistakes.',
    check: (s) => s.flawlessWins >= 1,
  },
  {
    id: 'pure_logic',
    title: 'Pure Logic',
    description: 'Complete a puzzle without using any hints.',
    check: (s) => s.noHintWins >= 1,
  },
  {
    id: 'streak_3',
    title: 'Three-Day Focus',
    description: 'Maintain a 3-day winning streak.',
    check: (s) => s.longestStreak >= 3,
  },
  {
    id: 'streak_7',
    title: 'Weekly Ritual',
    description: 'Maintain a 7-day winning streak.',
    check: (s) => s.longestStreak >= 7,
  },
  {
    id: 'veteran_10',
    title: 'Dedicated Solver',
    description: 'Complete 10 puzzles.',
    check: (s) => s.gamesCompleted >= 10,
  },
  {
    id: 'hard_conqueror',
    title: 'Hard Conqueror',
    description: 'Complete a Hard puzzle.',
    check: (s) => s.byDifficulty.hard.completed >= 1,
  },
  {
    id: 'expert_mind',
    title: 'Expert Mind',
    description: 'Complete an Expert puzzle.',
    check: (s) => s.byDifficulty.expert.completed >= 1,
  },
  {
    id: 'master_ascended',
    title: 'Master Ascended',
    description: 'Complete a Master puzzle.',
    check: (s) => s.byDifficulty.master.completed >= 1,
  },
] as const;

export function evaluateUnlockedAchievements(stats: PlayerStatistics): string[] {
  return ACHIEVEMENT_CATALOG.filter((a) => a.check(stats)).map((a) => a.id);
}
