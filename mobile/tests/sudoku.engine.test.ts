import { describe, expect, it } from 'vitest';
import {
  countClues,
  countSolutions,
  createEmptyGrid,
  DIFFICULTIES,
  findConflictIndices,
  findNextHint,
  generateDailyPuzzle,
  generatePuzzle,
  getDailyChallengeMeta,
  gridToString,
  hasUniqueSolution,
  isGridConsistent,
  isSolvedGrid,
  parseGridString,
  ratePuzzle,
  solveGrid,
  SudokuEngineError,
} from '../src/domain/sudoku';

describe('Pure Sudoku Domain Engine', () => {
  it('generates valid uniquely solvable puzzles for all five difficulties', () => {
    for (const difficulty of DIFFICULTIES) {
      const generated = generatePuzzle({
        difficulty,
        seed: `test-seed-${difficulty}`,
        maxAttempts: 25,
      });

      expect(generated.puzzle).toHaveLength(81);
      expect(generated.solution).toHaveLength(81);
      expect(isGridConsistent(generated.puzzle)).toBe(true);
      expect(isSolvedGrid(generated.solution)).toBe(true);
      expect(countSolutions(generated.puzzle, 2)).toBe(1);
      expect(hasUniqueSolution(generated.puzzle)).toBe(true);
      expect(countClues(generated.puzzle)).toBe(generated.clues);
      expect(generated.clues).toBeGreaterThanOrEqual(17);

      // Every given clue matches the solution
      for (let i = 0; i < 81; i++) {
        if (generated.puzzle[i] !== 0) {
          expect(generated.puzzle[i]).toBe(generated.solution[i]);
        }
      }
    }
  });

  it('produces identical puzzles for the same seed and difficulty', () => {
    const a = generatePuzzle({ difficulty: 'medium', seed: 'determinism-42', maxAttempts: 15 });
    const b = generatePuzzle({ difficulty: 'medium', seed: 'determinism-42', maxAttempts: 15 });

    expect(a.puzzleId).toBe(b.puzzleId);
    expect(gridToString(a.puzzle)).toBe(gridToString(b.puzzle));
    expect(gridToString(a.solution)).toBe(gridToString(b.solution));
  });

  it('generates deterministic daily challenges from UTC date string', () => {
    const meta1 = getDailyChallengeMeta('2026-12-20');
    const meta2 = getDailyChallengeMeta('2026-12-20');
    expect(meta1).toEqual(meta2);

    const puzzle = generateDailyPuzzle('2026-12-20');
    expect(puzzle.puzzleId).toBe(meta1.puzzleId);
    expect(hasUniqueSolution(puzzle.puzzle)).toBe(true);

    expect(() => getDailyChallengeMeta('20-12-2026')).toThrow(SudokuEngineError);
  });

  it('detects multiple solutions and caps countSolutions at limit', () => {
    const empty = createEmptyGrid();
    expect(countSolutions(empty, 2)).toBe(2);
    expect(hasUniqueSolution(empty)).toBe(false);
  });

  it('detects inconsistent grids and conflict indices', () => {
    const grid = createEmptyGrid();
    grid[0] = 5;
    grid[1] = 5; // Same row conflict
    expect(isGridConsistent(grid)).toBe(false);
    const conflicts = findConflictIndices(grid);
    expect(conflicts.has(0)).toBe(true);
    expect(conflicts.has(1)).toBe(true);
    expect(solveGrid(grid)).toBeNull();
  });

  it('parses and round-trips grid strings cleanly', () => {
    const raw =
      '530070000600195000098000060800060003400803001700020006060000280000419005000080079';
    const parsed = parseGridString(raw);
    expect(gridToString(parsed)).toBe(raw);
    expect(hasUniqueSolution(parsed)).toBe(true);
    const solved = solveGrid(parsed);
    expect(solved).not.toBeNull();
    expect(isSolvedGrid(solved!)).toBe(true);
    expect(ratePuzzle(parsed).score).toBeGreaterThan(0);
  });

  it('selects deterministic logical hints and catches incorrect cells', () => {
    const gen = generatePuzzle({ difficulty: 'easy', seed: 'hint-test', maxAttempts: 15 });
    const hint = findNextHint(gen.puzzle, gen.solution);
    expect(hint.targetIndex).toBeGreaterThanOrEqual(0);
    expect(hint.targetIndex).toBeLessThan(81);
    expect(gen.puzzle[hint.targetIndex]).toBe(0);
    expect(hint.digit).toBe(gen.solution[hint.targetIndex]);
    expect(hint.explanation.length).toBeGreaterThan(10);

    // Put an incorrect digit in an empty cell and verify hint points it out.
    const wrongBoard = gen.puzzle.slice();
    const emptyIdx = wrongBoard.indexOf(0);
    const correctDigit = gen.solution[emptyIdx]!;
    wrongBoard[emptyIdx] = correctDigit === 9 ? 1 : ((correctDigit + 1) as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9);
    const fixHint = findNextHint(wrongBoard, gen.solution);
    expect(fixHint.targetIndex).toBe(emptyIdx);
    expect(fixHint.digit).toBe(correctDigit);
  });
});
