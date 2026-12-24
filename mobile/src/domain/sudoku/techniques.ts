import {
  ALL_DIGITS,
  CELL_COUNT,
  type CellValue,
  type Digit,
  type HintStep,
  type TechniqueStats,
  SudokuEngineError,
} from './types';
import {
  ALL_UNITS,
  BOX_UNITS,
  boxOf,
  cloneGrid,
  COL_UNITS,
  colOf,
  computeCandidateMasks,
  digitBit,
  firstDigitInMask,
  maskToDigits,
  PEERS,
  popcount,
  ROW_UNITS,
  rowOf,
} from './grid';

function unitLabel(unitIdx: number): string {
  if (unitIdx < 9) return `row ${unitIdx + 1}`;
  if (unitIdx < 18) return `column ${unitIdx - 8}`;
  return `box ${unitIdx - 17}`;
}

function cellLabel(index: number): string {
  return `R${rowOf(index) + 1}C${colOf(index) + 1}`;
}

function eliminateFromPeers(masks: number[], index: number, digit: Digit): void {
  const bit = ~digitBit(digit);
  for (const peer of PEERS[index]!) {
    masks[peer]! &= bit;
  }
}

interface NakedSingleMove {
  index: number;
  digit: Digit;
}

function findNakedSingle(board: readonly CellValue[], masks: readonly number[]): NakedSingleMove | null {
  for (let i = 0; i < CELL_COUNT; i++) {
    if (board[i] !== 0) continue;
    const mask = masks[i]!;
    if (popcount(mask) === 1) {
      return { index: i, digit: firstDigitInMask(mask) };
    }
  }
  return null;
}

interface HiddenSingleMove {
  index: number;
  digit: Digit;
  unitIdx: number;
}

function findHiddenSingle(board: readonly CellValue[], masks: readonly number[]): HiddenSingleMove | null {
  for (let unitIdx = 0; unitIdx < ALL_UNITS.length; unitIdx++) {
    const unit = ALL_UNITS[unitIdx]!;
    for (const d of ALL_DIGITS) {
      const bit = digitBit(d);
      let count = 0;
      let target = -1;
      for (const idx of unit) {
        if (board[idx] !== 0) continue;
        if ((masks[idx]! & bit) !== 0) {
          count++;
          target = idx;
          if (count > 1) break;
        }
      }
      if (count === 1 && target !== -1) {
        return { index: target, digit: d, unitIdx };
      }
    }
  }
  return null;
}

interface EliminationResult {
  changed: boolean;
  description: string;
  highlightIndices: number[];
}

/**
 * Locked candidates (pointing pairs/triples): if all candidates for digit d in a box
 * share a single row or column, remove d from other cells in that row/column.
 */
function applyPointingPairs(board: readonly CellValue[], masks: number[]): EliminationResult | null {
  for (let boxIdx = 0; boxIdx < BOX_UNITS.length; boxIdx++) {
    const box = BOX_UNITS[boxIdx]!;
    for (const d of ALL_DIGITS) {
      const bit = digitBit(d);
      const positions: number[] = [];
      for (const idx of box) {
        if (board[idx] === 0 && (masks[idx]! & bit) !== 0) {
          positions.push(idx);
        }
      }
      if (positions.length < 2 || positions.length > 3) continue;

      const firstRow = rowOf(positions[0]!);
      const firstCol = colOf(positions[0]!);
      const sameRow = positions.every((p) => rowOf(p) === firstRow);
      const sameCol = positions.every((p) => colOf(p) === firstCol);

      if (sameRow) {
        let changed = false;
        for (const idx of ROW_UNITS[firstRow]!) {
          if (boxOf(idx) === boxIdx || board[idx] !== 0) continue;
          if ((masks[idx]! & bit) !== 0) {
            masks[idx]! &= ~bit;
            changed = true;
          }
        }
        if (changed) {
          return {
            changed: true,
            description: `In box ${boxIdx + 1}, digit ${d} can only appear in row ${firstRow + 1}, eliminating it elsewhere in that row.`,
            highlightIndices: positions,
          };
        }
      }

      if (sameCol) {
        let changed = false;
        for (const idx of COL_UNITS[firstCol]!) {
          if (boxOf(idx) === boxIdx || board[idx] !== 0) continue;
          if ((masks[idx]! & bit) !== 0) {
            masks[idx]! &= ~bit;
            changed = true;
          }
        }
        if (changed) {
          return {
            changed: true,
            description: `In box ${boxIdx + 1}, digit ${d} can only appear in column ${firstCol + 1}, eliminating it elsewhere in that column.`,
            highlightIndices: positions,
          };
        }
      }
    }
  }
  return null;
}

/**
 * Naked pairs: two cells in the same unit share the exact same two candidates.
 */
function applyNakedPairs(board: readonly CellValue[], masks: number[]): EliminationResult | null {
  for (let unitIdx = 0; unitIdx < ALL_UNITS.length; unitIdx++) {
    const unit = ALL_UNITS[unitIdx]!;
    const pairCells: number[] = [];
    for (const idx of unit) {
      if (board[idx] === 0 && popcount(masks[idx]!) === 2) {
        pairCells.push(idx);
      }
    }
    for (let i = 0; i < pairCells.length; i++) {
      for (let j = i + 1; j < pairCells.length; j++) {
        const a = pairCells[i]!;
        const b = pairCells[j]!;
        const pairMask = masks[a]!;
        if (pairMask !== masks[b]!) continue;

        let changed = false;
        for (const idx of unit) {
          if (idx === a || idx === b || board[idx] !== 0) continue;
          const nextMask = masks[idx]! & ~pairMask;
          if (nextMask !== masks[idx]!) {
            masks[idx] = nextMask;
            changed = true;
          }
        }
        if (changed) {
          const digits = maskToDigits(pairMask);
          return {
            changed: true,
            description: `Cells ${cellLabel(a)} and ${cellLabel(b)} form a naked pair {${digits.join(', ')}} in ${unitLabel(unitIdx)}.`,
            highlightIndices: [a, b],
          };
        }
      }
    }
  }
  return null;
}

/**
 * Hidden pairs: two digits in the same unit can only appear in the exact same two cells.
 */
function applyHiddenPairs(board: readonly CellValue[], masks: number[]): EliminationResult | null {
  for (let unitIdx = 0; unitIdx < ALL_UNITS.length; unitIdx++) {
    const unit = ALL_UNITS[unitIdx]!;
    const digitPositions = new Map<Digit, number[]>();

    for (const d of ALL_DIGITS) {
      const bit = digitBit(d);
      const pos: number[] = [];
      for (const idx of unit) {
        if (board[idx] === 0 && (masks[idx]! & bit) !== 0) {
          pos.push(idx);
        }
      }
      if (pos.length === 2) {
        digitPositions.set(d, pos);
      }
    }

    const entries = Array.from(digitPositions.entries());
    for (let i = 0; i < entries.length; i++) {
      for (let j = i + 1; j < entries.length; j++) {
        const [d1, p1] = entries[i]!;
        const [d2, p2] = entries[j]!;
        if (p1[0] !== p2[0] || p1[1] !== p2[1]) continue;

        const keepMask = digitBit(d1) | digitBit(d2);
        const a = p1[0]!;
        const b = p1[1]!;
        if ((masks[a]! & ~keepMask) !== 0 || (masks[b]! & ~keepMask) !== 0) {
          masks[a] = masks[a]! & keepMask;
          masks[b] = masks[b]! & keepMask;
          return {
            changed: true,
            description: `Digits {${d1}, ${d2}} can only go in ${cellLabel(a)} and ${cellLabel(b)} in ${unitLabel(unitIdx)}.`,
            highlightIndices: [a, b],
          };
        }
      }
    }
  }
  return null;
}

/**
 * Rates a puzzle using human-style logical techniques (no guessing).
 * Returns exact technique usage counts and a numeric score used for difficulty tiering.
 */
export function ratePuzzle(puzzle: readonly CellValue[]): TechniqueStats {
  const board = cloneGrid(puzzle);
  const masks = computeCandidateMasks(board);

  let nakedSingles = 0;
  let hiddenSingles = 0;
  let pointingPairs = 0;
  let nakedPairs = 0;
  let hiddenPairs = 0;
  let maxTechniqueLevel = 1;

  let madeProgress = true;
  while (madeProgress) {
    madeProgress = false;

    const naked = findNakedSingle(board, masks);
    if (naked) {
      board[naked.index] = naked.digit;
      masks[naked.index] = 0;
      eliminateFromPeers(masks, naked.index, naked.digit);
      nakedSingles++;
      madeProgress = true;
      continue;
    }

    const hidden = findHiddenSingle(board, masks);
    if (hidden) {
      board[hidden.index] = hidden.digit;
      masks[hidden.index] = 0;
      eliminateFromPeers(masks, hidden.index, hidden.digit);
      hiddenSingles++;
      maxTechniqueLevel = Math.max(maxTechniqueLevel, 2);
      madeProgress = true;
      continue;
    }

    const pointing = applyPointingPairs(board, masks);
    if (pointing) {
      pointingPairs++;
      maxTechniqueLevel = Math.max(maxTechniqueLevel, 3);
      madeProgress = true;
      continue;
    }

    const nakedPair = applyNakedPairs(board, masks);
    if (nakedPair) {
      nakedPairs++;
      maxTechniqueLevel = Math.max(maxTechniqueLevel, 4);
      madeProgress = true;
      continue;
    }

    const hiddenPair = applyHiddenPairs(board, masks);
    if (hiddenPair) {
      hiddenPairs++;
      maxTechniqueLevel = Math.max(maxTechniqueLevel, 5);
      madeProgress = true;
      continue;
    }
  }

  const remainingEmpty = board.reduce<number>((sum, cell) => sum + (cell === 0 ? 1 : 0), 0);
  const solvedLogically = remainingEmpty === 0;
  const requiredBacktracking = !solvedLogically;

  if (requiredBacktracking) {
    maxTechniqueLevel = 6;
  }

  const score =
    nakedSingles * 1 +
    hiddenSingles * 3 +
    pointingPairs * 10 +
    nakedPairs * 14 +
    hiddenPairs * 18 +
    remainingEmpty * 6 +
    (requiredBacktracking ? 40 : 0);

  return {
    nakedSingles,
    hiddenSingles,
    pointingPairs,
    nakedPairs,
    hiddenPairs,
    requiredBacktracking,
    score,
    maxTechniqueLevel,
    solvedLogically,
  };
}

/**
 * Deterministically picks the best logical next hint step for the current board.
 * Explains the technique used and gives the exact digit to place.
 */
export function findNextHint(
  currentBoard: readonly CellValue[],
  solution: readonly CellValue[],
): HintStep {
  if (currentBoard.length !== CELL_COUNT || solution.length !== CELL_COUNT) {
    throw new SudokuEngineError('INVALID_BOARD', 'Board and solution must both have 81 cells.');
  }

  // First check if the player has any incorrect non-empty cell.
  for (let i = 0; i < CELL_COUNT; i++) {
    const val = currentBoard[i]!;
    if (val !== 0 && val !== solution[i]) {
      const correctDigit = solution[i] as Digit;
      return {
        technique: 'solution_cell',
        title: 'Fix Incorrect Cell',
        explanation: `${cellLabel(i)} currently contains ${val}, which doesn't match the solution. The right digit here is ${correctDigit}.`,
        targetIndex: i,
        targetRow: rowOf(i),
        targetCol: colOf(i),
        digit: correctDigit,
        highlightIndices: [i],
      };
    }
  }

  const masks = computeCandidateMasks(currentBoard);

  // 1. Naked single
  const naked = findNakedSingle(currentBoard, masks);
  if (naked) {
    const peerIndices = PEERS[naked.index]!.filter((p) => currentBoard[p] !== 0);
    return {
      technique: 'naked_single',
      title: 'Naked Single',
      explanation: `Only ${naked.digit} can go in ${cellLabel(naked.index)} because every other digit already appears in its row, column, or box.`,
      targetIndex: naked.index,
      targetRow: rowOf(naked.index),
      targetCol: colOf(naked.index),
      digit: naked.digit,
      highlightIndices: peerIndices.slice(0, 8),
    };
  }

  // 2. Hidden single
  const hidden = findHiddenSingle(currentBoard, masks);
  if (hidden) {
    return {
      technique: 'hidden_single',
      title: 'Hidden Single',
      explanation: `In ${unitLabel(hidden.unitIdx)}, ${hidden.digit} has only one valid position: ${cellLabel(hidden.index)}.`,
      targetIndex: hidden.index,
      targetRow: rowOf(hidden.index),
      targetCol: colOf(hidden.index),
      digit: hidden.digit,
      highlightIndices: ALL_UNITS[hidden.unitIdx]!.slice(),
    };
  }

  // 3. Apply eliminations and see if a single opens up
  const workingMasks = masks.slice();
  const pointing = applyPointingPairs(currentBoard, workingMasks);
  if (pointing) {
    const followUp = findNakedSingle(currentBoard, workingMasks) ?? findHiddenSingle(currentBoard, workingMasks);
    if (followUp) {
      return {
        technique: 'pointing_pair',
        title: 'Pointing Pair Deduction',
        explanation: `${pointing.description} That leaves ${cellLabel(followUp.index)} as ${followUp.digit}.`,
        targetIndex: followUp.index,
        targetRow: rowOf(followUp.index),
        targetCol: colOf(followUp.index),
        digit: followUp.digit,
        highlightIndices: pointing.highlightIndices,
      };
    }
  }

  const nakedPair = applyNakedPairs(currentBoard, workingMasks);
  if (nakedPair) {
    const followUp = findNakedSingle(currentBoard, workingMasks) ?? findHiddenSingle(currentBoard, workingMasks);
    if (followUp) {
      return {
        technique: 'naked_pair',
        title: 'Naked Pair Deduction',
        explanation: `${nakedPair.description} After eliminating those digits, ${cellLabel(followUp.index)} must be ${followUp.digit}.`,
        targetIndex: followUp.index,
        targetRow: rowOf(followUp.index),
        targetCol: colOf(followUp.index),
        digit: followUp.digit,
        highlightIndices: nakedPair.highlightIndices,
      };
    }
  }

  const hiddenPair = applyHiddenPairs(currentBoard, workingMasks);
  if (hiddenPair) {
    const followUp = findNakedSingle(currentBoard, workingMasks) ?? findHiddenSingle(currentBoard, workingMasks);
    if (followUp) {
      return {
        technique: 'hidden_pair',
        title: 'Hidden Pair Deduction',
        explanation: `${hiddenPair.description} That reveals ${cellLabel(followUp.index)} is ${followUp.digit}.`,
        targetIndex: followUp.index,
        targetRow: rowOf(followUp.index),
        targetCol: colOf(followUp.index),
        digit: followUp.digit,
        highlightIndices: hiddenPair.highlightIndices,
      };
    }
  }

  // 4. Deterministic fallback: pick the empty cell with fewest remaining candidates.
  let bestIndex = -1;
  let bestCount = 10;
  for (let i = 0; i < CELL_COUNT; i++) {
    if (currentBoard[i] !== 0) continue;
    const count = popcount(masks[i]!);
    if (count < bestCount) {
      bestCount = count;
      bestIndex = i;
    }
  }

  if (bestIndex === -1) {
    throw new SudokuEngineError('BOARD_ALREADY_COMPLETE', 'No empty cells remain to hint.');
  }

  const digit = solution[bestIndex] as Digit;
  return {
    technique: 'solution_cell',
    title: 'Strategic Reveal',
    explanation: `This position requires deeper chain analysis. Placing ${digit} in ${cellLabel(bestIndex)} opens up the next steps.`,
    targetIndex: bestIndex,
    targetRow: rowOf(bestIndex),
    targetCol: colOf(bestIndex),
    digit,
    highlightIndices: [bestIndex],
  };
}
