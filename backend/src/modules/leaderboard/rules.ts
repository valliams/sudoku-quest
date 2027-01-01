import crypto from 'node:crypto';
import type { GameRecord } from '../../database/store.js';

export const GROUP_SIZE = 100;
export const WINNERS_PER_BOARD = 3;
/** Extra hints in a coupon, by rank. */
export const COUPON_HINTS = { weekly: [3, 2, 1], monthly: [10, 6, 3] } as const;
/** Boards with fewer players who earned trophies pay hints: an empty district is not worth a gift card. */
export const MIN_PLAYERS_FOR_VOUCHER = 10;
/** Games finished offline can still arrive this long after a period ends, before winners are fixed. */
export const FINALIZE_DELAY_MS = 6 * 3_600_000;

const TROPHIES = { easy: 10, medium: 20, hard: 35, expert: 55, master: 80 } as const;
const FLAWLESS_BONUS = 5;
const NO_HINT_BONUS = 5;
const DAILY_BONUS = 10;
/** Nobody fills in a whole puzzle faster than this. */
const MIN_DURATION_SECONDS = 30;
const MAX_CLOCK_SKEW_MS = 5 * 60_000;

export function calculateTrophies(
  game: Pick<GameRecord, 'difficulty' | 'outcome' | 'durationSeconds' | 'mistakes' | 'hintsUsed' | 'isDailyChallenge' | 'endedAt'>,
  nowIso: string,
): number {
  if (game.outcome !== 'completed' || game.durationSeconds < MIN_DURATION_SECONDS) return 0;
  // A device clock set ahead must not collect trophies for coming weeks.
  if (Date.parse(game.endedAt) > Date.parse(nowIso) + MAX_CLOCK_SKEW_MS) return 0;
  return (
    TROPHIES[game.difficulty] +
    (game.mistakes === 0 ? FLAWLESS_BONUS : 0) +
    (game.hintsUsed === 0 ? NO_HINT_BONUS : 0) +
    (game.isDailyChallenge ? DAILY_BONUS : 0)
  );
}

export interface Period {
  type: 'weekly' | 'monthly';
  /** First day, `YYYY-MM-DD` in UTC. */
  start: string;
  startsAt: string;
  endsAt: string;
}

function period(type: Period['type'], start: number, end: number): Period {
  const startsAt = new Date(start).toISOString();
  return { type, start: startsAt.slice(0, 10), startsAt, endsAt: new Date(end).toISOString() };
}

export function weekOf(date: Date): Period {
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  const at = (offset: number) =>
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - daysSinceMonday + offset);
  return period('weekly', at(0), at(7));
}

export function monthOf(date: Date): Period {
  const at = (offset: number) => Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset, 1);
  return period('monthly', at(0), at(1));
}

const ADJECTIVES = [
  'Amber', 'Bold', 'Brave', 'Bright', 'Calm', 'Clever', 'Cosmic', 'Daring', 'Eager', 'Gentle',
  'Golden', 'Happy', 'Jolly', 'Keen', 'Lucky', 'Mellow', 'Nimble', 'Quiet', 'Rapid', 'Silver',
  'Sunny', 'Swift', 'Witty', 'Zen',
];
const ANIMALS = [
  'Badger', 'Beaver', 'Crane', 'Dolphin', 'Eagle', 'Falcon', 'Fox', 'Gecko', 'Heron', 'Koala',
  'Lemur', 'Lynx', 'Magpie', 'Otter', 'Owl', 'Panda', 'Puffin', 'Raven', 'Robin', 'Seal',
  'Tiger', 'Turtle', 'Whale', 'Wolf',
];

/** Names are generated, not typed, so there is nothing to moderate and no real name to leak. */
export function generateNickname(): string {
  const pick = (list: readonly string[]) => list[crypto.randomInt(list.length)]!;
  return `${pick(ADJECTIVES)} ${pick(ANIMALS)} ${crypto.randomInt(100, 1000)}`;
}
