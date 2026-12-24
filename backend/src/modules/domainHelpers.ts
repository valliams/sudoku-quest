import crypto from 'node:crypto';
import type { GameRecord, ProgressionLedgerEntry } from '../database/store.js';

const DIFFICULTIES = ['easy', 'medium', 'hard', 'expert', 'master'] as const;

export function hashSeed(seed: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function getDailyChallengeDescriptor(dateStr: string) {
  const generatorVersion = 'v1';
  const dayHash = hashSeed(`daily:${generatorVersion}:${dateStr}`);
  const schedule = ['easy', 'medium', 'medium', 'hard', 'medium', 'hard', 'expert'] as const;
  return {
    date: dateStr,
    puzzleId: `daily-${dateStr}-${generatorVersion}`,
    seed: `daily-challenge:${dateStr}:${generatorVersion}`,
    difficulty: schedule[dayHash % schedule.length]!,
    generatorVersion,
  };
}

export function deriveServerStatistics(games: readonly GameRecord[], ledger: readonly ProgressionLedgerEntry[]) {
  const byDifficulty: Record<
    string,
    { played: number; completed: number; failed: number; abandoned: number; bestTimeSeconds: number | null; totalMistakes: number; totalHintsUsed: number }
  > = {};

  for (const d of DIFFICULTIES) {
    byDifficulty[d] = {
      played: 0,
      completed: 0,
      failed: 0,
      abandoned: 0,
      bestTimeSeconds: null,
      totalMistakes: 0,
      totalHintsUsed: 0,
    };
  }

  let gamesCompleted = 0;
  let gamesFailed = 0;
  let gamesAbandoned = 0;
  let totalPlaySeconds = 0;
  let totalMistakes = 0;
  let totalHintsUsed = 0;

  for (const g of games) {
    const b = byDifficulty[g.difficulty]!;
    b.played++;
    b.totalMistakes += g.mistakes;
    b.totalHintsUsed += g.hintsUsed;
    totalPlaySeconds += g.durationSeconds;
    totalMistakes += g.mistakes;
    totalHintsUsed += g.hintsUsed;

    if (g.outcome === 'completed') {
      gamesCompleted++;
      b.completed++;
      if (b.bestTimeSeconds === null || g.durationSeconds < b.bestTimeSeconds) {
        b.bestTimeSeconds = g.durationSeconds;
      }
    } else if (g.outcome === 'failed') {
      gamesFailed++;
      b.failed++;
    } else {
      gamesAbandoned++;
      b.abandoned++;
    }
  }

  const totalXp = ledger
    .filter((entry) => entry.entryType === 'xp_earned' && entry.amount !== null)
    .reduce((sum, entry) => sum + (entry.amount ?? 0), 0);

  return {
    gamesStarted: games.length,
    gamesCompleted,
    gamesFailed,
    gamesAbandoned,
    winRate: games.length > 0 ? gamesCompleted / games.length : 0,
    totalPlaySeconds,
    totalMistakes,
    totalHintsUsed,
    totalXp,
    byDifficulty,
  };
}

export function deterministicUuidFromKey(key: string): string {
  const hash = crypto.createHash('sha256').update(key).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}
