import { describe, expect, it } from 'vitest';
import { generatePuzzle, type Digit } from '../src/domain/sudoku';
import {
  applyHintToGame,
  commitDigit,
  createGameSession,
  createInitialHintGateState,
  eraseCell,
  isCachedFreeHintUsableOffline,
  MAX_LIVES,
  previewNextHint,
  redoMove,
  toggleNote,
  transitionHintGate,
  undoMove,
} from '../src/domain/gameplay';
import {
  calculateGameXp,
  computeLevelProgress,
  deriveStatistics,
  difficultiesUnlockedBetween,
  evaluateUnlockedAchievements,
  isDifficultyUnlocked,
  resolvePlayableDifficulty,
} from '../src/domain/progression';

function wrongDigitFor(correct: number): Digit {
  return (correct === 9 ? 1 : correct + 1) as Digit;
}

describe('Gameplay Rules & Strict Three-Life System', () => {
  it('ends run as failed on 3rd incorrect committed digit and undo NEVER restores lives', () => {
    const generated = generatePuzzle({ difficulty: 'easy', seed: 'lives-test', maxAttempts: 15 });
    let state = createGameSession({ id: 'game-1', generated, nowIso: '2026-12-20T10:00:00Z' });

    const emptyIdx = state.puzzle.indexOf(0);
    const wrong = wrongDigitFor(state.solution[emptyIdx]!);

    // Mistake 1
    let res = commitDigit(state, emptyIdx, wrong, { autoCleanNotes: true }, '2026-12-20T10:00:01Z');
    expect(res.isMistake).toBe(true);
    expect(res.outcome).toBeNull();
    expect(res.state.mistakes).toBe(1);
    expect(res.state.livesRemaining).toBe(MAX_LIVES - 1);

    // Undo MUST NOT restore the lost life or decrement mistakes!
    const undone = undoMove(res.state, '2026-12-20T10:00:02Z');
    expect(undone.board[emptyIdx]).toBe(0);
    expect(undone.mistakes).toBe(1);
    expect(undone.livesRemaining).toBe(MAX_LIVES - 1);

    // Redo works on board state while preserving mistakes
    const redone = redoMove(undone, '2026-12-20T10:00:03Z');
    expect(redone.board[emptyIdx]).toBe(wrong);
    expect(redone.livesRemaining).toBe(MAX_LIVES - 1);

    // Notes and erase never cost lives
    const nextEmpty = state.puzzle.indexOf(0, emptyIdx + 1);
    const noted = toggleNote(undone, nextEmpty, 5, '2026-12-20T10:00:04Z');
    expect(noted.state.livesRemaining).toBe(MAX_LIVES - 1);
    expect(noted.state.notes[nextEmpty]).toEqual([5]);
    const erased = eraseCell(noted.state, nextEmpty, '2026-12-20T10:00:05Z');
    expect(erased.state.notes[nextEmpty]).toEqual([]);
    expect(erased.state.livesRemaining).toBe(MAX_LIVES - 1);

    // Mistake 2
    res = commitDigit(erased.state, nextEmpty, wrongDigitFor(state.solution[nextEmpty]!), { autoCleanNotes: true }, '2026-12-20T10:00:06Z');
    expect(res.state.livesRemaining).toBe(1);
    expect(res.outcome).toBeNull();

    // Mistake 3 -> immediate failure
    const thirdEmpty = state.puzzle.indexOf(0, nextEmpty + 1);
    res = commitDigit(res.state, thirdEmpty, wrongDigitFor(state.solution[thirdEmpty]!), { autoCleanNotes: true }, '2026-12-20T10:00:07Z');
    expect(res.outcome).toBe('failed');
    expect(res.state.status).toBe('failed');
    expect(res.state.livesRemaining).toBe(0);

    // Subsequent moves ignored after failure
    const ignored = commitDigit(res.state, thirdEmpty, state.solution[thirdEmpty] as Digit, { autoCleanNotes: true }, '2026-12-20T10:00:08Z');
    expect(ignored.changed).toBe(false);
  });

  it('prevents modifying given clues and auto-cleans peer notes on correct digit', () => {
    const generated = generatePuzzle({ difficulty: 'easy', seed: 'notes-clean', maxAttempts: 15 });
    let state = createGameSession({ id: 'game-2', generated, nowIso: '2026-12-20T10:00:00Z' });

    const givenIdx = state.puzzle.findIndex((v) => v !== 0);
    const blocked = commitDigit(state, givenIdx, 1, { autoCleanNotes: true }, '2026-12-20T10:00:01Z');
    expect(blocked.changed).toBe(false);

    const targetIdx = state.puzzle.findIndex((v) => v === 0);
    const targetRow = Math.floor(targetIdx / 9);
    const targetDigit = state.solution[targetIdx] as Digit;
    const peerEmpty = state.puzzle.findIndex((v, i) => v === 0 && i !== targetIdx && Math.floor(i / 9) === targetRow);

    if (peerEmpty !== -1) {
      state = toggleNote(state, peerEmpty, targetDigit, '2026-12-20T10:00:02Z').state;
      expect(state.notes[peerEmpty]).toContain(targetDigit);
      state = commitDigit(state, targetIdx, targetDigit, { autoCleanNotes: true }, '2026-12-20T10:00:03Z').state;
      expect(state.notes[peerEmpty]).not.toContain(targetDigit);
    }
  });

  it('applies hints as a separate command and locks hinted cells', () => {
    const generated = generatePuzzle({ difficulty: 'easy', seed: 'hint-apply', maxAttempts: 15 });
    const state = createGameSession({ id: 'game-3', generated, nowIso: '2026-12-20T10:00:00Z' });
    const hint = previewNextHint(state);
    expect(state.hintsUsed).toBe(0);

    const applied = applyHintToGame(state, hint, { autoCleanNotes: true }, '2026-12-20T10:00:05Z');
    expect(applied.state.hintsUsed).toBe(1);
    expect(applied.state.board[hint.targetIndex]).toBe(hint.digit);
    expect(applied.state.hintedIndices).toContain(hint.targetIndex);
    // Hinted cell cannot be erased or overwritten
    expect(eraseCell(applied.state, hint.targetIndex, '2026-12-20T10:00:06Z').changed).toBe(false);
  });
});

describe('Hint Gate State Machine & Offline Cache Security', () => {
  it('NEVER grants a hint on client ad-earned callback alone', () => {
    let gate = createInitialHintGateState();
    gate = transitionHintGate(gate, {
      type: 'SYNC_FREE_USED',
      entitlementDate: '2026-12-20',
      nextResetAt: '2026-12-21T00:00:00Z',
      availableCredits: 0,
    });
    expect(gate.status).toBe('ad_required');

    gate = transitionHintGate(gate, { type: 'AD_LOAD_STARTED' });
    expect(gate.status).toBe('ad_loading');

    gate = transitionHintGate(gate, { type: 'AD_SHOW_STARTED', rewardSessionId: 'sess-1' });
    expect(gate.status).toBe('ad_showing');

    // Client earned callback MUST go to pending_verification, NEVER reward_available!
    gate = transitionHintGate(gate, { type: 'AD_CLIENT_EARNED_UX_ONLY' });
    expect(gate.status).toBe('pending_verification');
    expect(gate.rewardCreditId).toBeNull();

    // Only server-verified SSV unlocks the credit!
    gate = transitionHintGate(gate, { type: 'SSV_VERIFIED', rewardCreditId: 'credit-1', availableCredits: 1 });
    expect(gate.status).toBe('reward_available');
    expect(gate.rewardCreditId).toBe('credit-1');

    // Consuming returns to ad_required
    gate = transitionHintGate(gate, { type: 'REWARD_HINT_APPLIED', availableCredits: 0, nextRewardCreditId: null });
    expect(gate.status).toBe('ad_required');
  });

  it('validates offline cache expiry and UTC date strictly', () => {
    const validNow = Date.parse('2026-12-20T10:00:00Z');
    const snapshot = {
      entitlementDate: '2026-12-20',
      freeHintAvailable: true,
      serverTime: '2026-12-20T09:00:00Z',
      nextResetAt: '2026-12-21T00:00:00Z',
      fetchedAt: '2026-12-20T09:00:00Z',
      cacheExpiresAt: '2026-12-20T13:00:00Z',
      policy: 'UTC',
      signatureOrIntegrityToken: null,
    };

    expect(isCachedFreeHintUsableOffline(snapshot, validNow)).toBe(true);
    // Expired cache
    expect(isCachedFreeHintUsableOffline(snapshot, Date.parse('2026-12-20T13:01:00Z'))).toBe(false);
    // Wrong UTC date
    expect(isCachedFreeHintUsableOffline(snapshot, Date.parse('2026-12-21T00:05:00Z'))).toBe(false);
    // Already used
    expect(isCachedFreeHintUsableOffline({ ...snapshot, freeHintAvailable: false }, validNow)).toBe(false);
  });
});

describe('Progression, XP, Streaks & Achievements', () => {
  it('computes XP, level progress, streaks, and achievements accurately', () => {
    const records = [
      {
        id: 'g1',
        puzzleId: 'p1',
        difficulty: 'hard' as const,
        outcome: 'completed' as const,
        durationSeconds: 300,
        mistakes: 0,
        hintsUsed: 0,
        isDailyChallenge: true,
        startedAt: '2026-12-18T10:00:00Z',
        endedAt: '2026-12-18T10:05:00Z',
        resultEventId: 'e1',
      },
      {
        id: 'g2',
        puzzleId: 'p2',
        difficulty: 'medium' as const,
        outcome: 'completed' as const,
        durationSeconds: 200,
        mistakes: 1,
        hintsUsed: 0,
        startedAt: '2026-12-19T10:00:00Z',
        endedAt: '2026-12-19T10:03:20Z',
        resultEventId: 'e2',
      },
      {
        id: 'g3',
        puzzleId: 'p3',
        difficulty: 'easy' as const,
        outcome: 'completed' as const,
        durationSeconds: 120,
        mistakes: 0,
        hintsUsed: 1,
        startedAt: '2026-12-20T10:00:00Z',
        endedAt: '2026-12-20T10:02:00Z',
        resultEventId: 'e3',
      },
    ];

    expect(calculateGameXp(records[0]!)).toBe(175 + 35 + 25 + 50);
    const stats = deriveStatistics(records, '2026-12-20');
    expect(stats.gamesCompleted).toBe(3);
    expect(stats.currentStreak).toBe(3);
    expect(stats.longestStreak).toBe(3);
    expect(computeLevelProgress(stats.totalXp).level).toBeGreaterThanOrEqual(2);

    const unlocked = evaluateUnlockedAchievements(stats);
    expect(unlocked).toContain('first_victory');
    expect(unlocked).toContain('flawless_solve');
    expect(unlocked).toContain('pure_logic');
    expect(unlocked).toContain('streak_3');
    expect(unlocked).toContain('hard_conqueror');
  });

  it('unlocks difficulties by level', () => {
    expect(isDifficultyUnlocked('easy', 1)).toBe(true);
    expect(isDifficultyUnlocked('medium', 2)).toBe(false);
    expect(isDifficultyUnlocked('medium', 3)).toBe(true);
    expect(isDifficultyUnlocked('master', 14)).toBe(false);
    expect(isDifficultyUnlocked('master', 15)).toBe(true);

    expect(resolvePlayableDifficulty('expert', 1)).toBe('easy');
    expect(resolvePlayableDifficulty('expert', 8)).toBe('hard');
    expect(resolvePlayableDifficulty('medium', 9)).toBe('medium');

    expect(difficultiesUnlockedBetween(1, 2)).toEqual([]);
    expect(difficultiesUnlockedBetween(1, 5)).toEqual(['medium', 'hard']);
    expect(difficultiesUnlockedBetween(5, 6)).toEqual([]);
  });
});
