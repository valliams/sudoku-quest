import {
  CELL_COUNT,
  type CellValue,
  type Difficulty,
  type GeneratedPuzzle,
  GENERATOR_VERSION,
  type Grid,
  SudokuEngineError,
  type TechniqueStats,
} from './types';
import { cloneGrid, countClues, createEmptyGrid, isSolvedGrid } from './grid';
import { createSeededRng, hashSeed } from './prng';
import { hasUniqueSolution, solveGrid } from './solver';
import { ratePuzzle } from './techniques';

interface DifficultyProfile {
  minClues: number;
  maxClues: number;
  minScore: number;
  maxScore: number;
  minTechniqueLevel: number;
  maxTechniqueLevel: number;
  maxAttempts: number;
  symmetricRemoval: boolean;
}

const DIFFICULTY_PROFILES: Record<Difficulty, DifficultyProfile> = {
  easy: {
    minClues: 36,
    maxClues: 44,
    minScore: 25,
    maxScore: 85,
    minTechniqueLevel: 1,
    maxTechniqueLevel: 2,
    maxAttempts: 40,
    symmetricRemoval: true,
  },
  medium: {
    minClues: 30,
    maxClues: 36,
    minScore: 70,
    maxScore: 145,
    minTechniqueLevel: 2,
    maxTechniqueLevel: 3,
    maxAttempts: 60,
    symmetricRemoval: true,
  },
  hard: {
    minClues: 26,
    maxClues: 32,
    minScore: 105,
    maxScore: 230,
    minTechniqueLevel: 2,
    maxTechniqueLevel: 5,
    maxAttempts: 80,
    symmetricRemoval: true,
  },
  expert: {
    minClues: 23,
    maxClues: 29,
    minScore: 150,
    maxScore: 420,
    minTechniqueLevel: 3,
    maxTechniqueLevel: 6,
    maxAttempts: 100,
    symmetricRemoval: false,
  },
  master: {
    minClues: 21,
    maxClues: 27,
    minScore: 190,
    maxScore: 9999,
    minTechniqueLevel: 4,
    maxTechniqueLevel: 6,
    maxAttempts: 120,
    symmetricRemoval: false,
  },
};

export interface GeneratePuzzleOptions {
  difficulty: Difficulty;
  seed?: string;
  puzzleId?: string;
  maxAttempts?: number;
}

function buildPuzzleId(difficulty: Difficulty, seed: string): string {
  const hash = hashSeed(`${difficulty}:${GENERATOR_VERSION}:${seed}`).toString(16).padStart(8, '0');
  return `${difficulty}-${GENERATOR_VERSION}-${hash}`;
}

export function classifyDifficulty(stats: TechniqueStats, clues: number): Difficulty {
  if (stats.requiredBacktracking || (stats.maxTechniqueLevel >= 5 && clues <= 27) || stats.score >= 250) {
    return 'master';
  }
  if (stats.maxTechniqueLevel >= 4 || (stats.maxTechniqueLevel >= 3 && clues <= 29) || stats.score >= 165) {
    return 'expert';
  }
  if (stats.maxTechniqueLevel >= 3 || stats.score >= 115 || clues <= 31) {
    return 'hard';
  }
  if (stats.maxTechniqueLevel >= 2 || stats.score >= 70 || clues <= 36) {
    return 'medium';
  }
  return 'easy';
}

function matchesProfile(profile: DifficultyProfile, stats: TechniqueStats, clues: number): boolean {
  return (
    clues >= profile.minClues &&
    clues <= profile.maxClues &&
    stats.score >= profile.minScore &&
    stats.score <= profile.maxScore &&
    stats.maxTechniqueLevel >= profile.minTechniqueLevel &&
    stats.maxTechniqueLevel <= profile.maxTechniqueLevel
  );
}

function scoreDistanceToProfile(profile: DifficultyProfile, stats: TechniqueStats): number {
  const targetScore = (profile.minScore + Math.min(profile.maxScore, 420)) / 2;
  const levelPenalty =
    stats.maxTechniqueLevel < profile.minTechniqueLevel
      ? (profile.minTechniqueLevel - stats.maxTechniqueLevel) * 60
      : stats.maxTechniqueLevel > profile.maxTechniqueLevel
        ? (stats.maxTechniqueLevel - profile.maxTechniqueLevel) * 60
        : 0;
  return Math.abs(stats.score - targetScore) + levelPenalty;
}

function carvePuzzle(
  solution: readonly CellValue[],
  targetClues: number,
  symmetric: boolean,
  rng: ReturnType<typeof createSeededRng>,
): Grid {
  const puzzle = cloneGrid(solution);
  const allIndices = Array.from({ length: CELL_COUNT }, (_, i) => i);
  const order = rng.shuffle(allIndices);
  const visited = new Set<number>();
  let remaining = CELL_COUNT;

  for (const idx of order) {
    if (remaining <= targetClues) break;
    if (visited.has(idx)) continue;

    const mirrorIdx = CELL_COUNT - 1 - idx;
    const toRemove =
      symmetric && mirrorIdx !== idx && !visited.has(mirrorIdx) && remaining - 2 >= targetClues
        ? [idx, mirrorIdx]
        : [idx];

    for (const rIdx of toRemove) visited.add(rIdx);

    const backup = toRemove.map((rIdx) => puzzle[rIdx]!);
    for (const rIdx of toRemove) puzzle[rIdx] = 0;

    if (!hasUniqueSolution(puzzle)) {
      for (let i = 0; i < toRemove.length; i++) {
        puzzle[toRemove[i]!] = backup[i]!;
      }
      continue;
    }

    remaining -= toRemove.length;
  }

  return puzzle;
}

/**
 * Generates a valid, uniquely solvable 9×9 Sudoku puzzle for the requested difficulty.
 * Yields between attempts so callers can keep the UI responsive.
 * Uses bounded retries and guarantees `hasUniqueSolution(puzzle) === true`.
 */
function* generationSteps(options: GeneratePuzzleOptions): Generator<void, GeneratedPuzzle, void> {
  const { difficulty } = options;
  const profile = DIFFICULTY_PROFILES[difficulty];
  if (!profile) {
    throw new SudokuEngineError('INVALID_DIFFICULTY', `Unsupported difficulty: ${String(difficulty)}`);
  }

  const seed = options.seed ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const maxAttempts = options.maxAttempts ?? profile.maxAttempts;
  if (maxAttempts < 1 || !Number.isFinite(maxAttempts)) {
    throw new SudokuEngineError('INVALID_MAX_ATTEMPTS', `maxAttempts must be positive, got ${maxAttempts}.`);
  }

  let bestCandidate: GeneratedPuzzle | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (attempt > 0) yield;
    const attemptRng = createSeededRng(`${seed}:${GENERATOR_VERSION}:${difficulty}:${attempt}`);
    const solution = solveGrid(createEmptyGrid(), attemptRng);
    if (!solution || !isSolvedGrid(solution)) {
      continue;
    }

    const clueRange = profile.maxClues - profile.minClues + 1;
    const targetClues = profile.minClues + attemptRng.nextInt(clueRange);
    const puzzle = carvePuzzle(solution, targetClues, profile.symmetricRemoval, attemptRng);
    const clues = countClues(puzzle);

    if (!hasUniqueSolution(puzzle)) {
      continue;
    }

    const stats = ratePuzzle(puzzle);
    const candidate: GeneratedPuzzle = {
      puzzleId: options.puzzleId ?? buildPuzzleId(difficulty, seed),
      difficulty,
      seed,
      generatorVersion: GENERATOR_VERSION,
      clues,
      puzzle,
      solution,
      stats,
    };

    if (matchesProfile(profile, stats, clues)) {
      return candidate;
    }

    const dist = scoreDistanceToProfile(profile, stats);
    if (dist < bestDistance) {
      bestDistance = dist;
      bestCandidate = candidate;
    }
  }

  if (bestCandidate) {
    return bestCandidate;
  }

  throw new SudokuEngineError(
    'GENERATION_FAILED',
    `Failed to generate a valid ${difficulty} puzzle after ${maxAttempts} attempts (seed=${seed}).`,
  );
}

export function generatePuzzle(options: GeneratePuzzleOptions): GeneratedPuzzle {
  const steps = generationSteps(options);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/** Same output as `generatePuzzle`, but hands control back to the event loop between attempts. */
export async function generatePuzzleAsync(options: GeneratePuzzleOptions): Promise<GeneratedPuzzle> {
  const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  const steps = generationSteps(options);
  await breathe();
  let step = steps.next();
  while (!step.done) {
    await breathe();
    step = steps.next();
  }
  return step.value;
}

/**
 * Deterministic daily challenge descriptor derived purely from UTC date string (YYYY-MM-DD).
 */
export function getDailyChallengeMeta(dateStr: string): {
  date: string;
  puzzleId: string;
  seed: string;
  difficulty: Difficulty;
  generatorVersion: string;
} {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    throw new SudokuEngineError('INVALID_DATE', `Expected YYYY-MM-DD date string, got "${dateStr}".`);
  }
  const dayHash = hashSeed(`daily:${GENERATOR_VERSION}:${dateStr}`);
  const schedule: readonly Difficulty[] = [
    'easy',
    'medium',
    'medium',
    'hard',
    'medium',
    'hard',
    'expert',
  ];
  const difficulty = schedule[dayHash % schedule.length]!;
  return {
    date: dateStr,
    puzzleId: `daily-${dateStr}-${GENERATOR_VERSION}`,
    seed: `daily-challenge:${dateStr}:${GENERATOR_VERSION}`,
    difficulty,
    generatorVersion: GENERATOR_VERSION,
  };
}

function dailyOptions(dateStr: string): GeneratePuzzleOptions {
  const { difficulty, seed, puzzleId } = getDailyChallengeMeta(dateStr);
  return { difficulty, seed, puzzleId };
}

export function generateDailyPuzzle(dateStr: string): GeneratedPuzzle {
  return generatePuzzle(dailyOptions(dateStr));
}

export function generateDailyPuzzleAsync(dateStr: string): Promise<GeneratedPuzzle> {
  return generatePuzzleAsync(dailyOptions(dateStr));
}
