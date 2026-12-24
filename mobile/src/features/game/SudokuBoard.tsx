import React, { memo, useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { boxOf, colOf, findConflictIndices, rowOf } from '../../domain/sudoku/grid';
import { ALL_DIGITS, type Grid, type NotesGrid } from '../../domain/sudoku/types';
import type { ThemePalette } from '../../shared/theme';

interface SudokuBoardProps {
  board: Grid;
  puzzle: Grid;
  solution: Grid;
  notes: NotesGrid;
  hintedIndices: number[];
  /** Largest outer size the board may take, in points. */
  maxSize: number;
  selectedIndex: number | null;
  highlightConflicts: boolean;
  highlightSameDigit: boolean;
  hintHighlightIndices?: number[];
  theme: ThemePalette;
  onSelectCell: (index: number) => void;
}

const BORDER = 2;

/** Memoized so the running timer never re-renders the board. */
export const SudokuBoard = memo(function SudokuBoard({
  board,
  puzzle,
  solution,
  notes,
  hintedIndices,
  maxSize,
  selectedIndex,
  highlightConflicts,
  highlightSameDigit,
  hintHighlightIndices,
  theme,
  onSelectCell,
}: SudokuBoardProps) {
  const cellSize = Math.floor((maxSize - BORDER * 2) / 9);
  const boardSize = cellSize * 9 + BORDER * 2;

  const conflicts = useMemo(
    () => (highlightConflicts ? findConflictIndices(board) : new Set<number>()),
    [board, highlightConflicts],
  );
  const hintSet = useMemo(() => new Set(hintHighlightIndices), [hintHighlightIndices]);
  const selectedDigit = selectedIndex !== null ? board[selectedIndex]! : 0;

  return (
    <View
      style={[
        styles.board,
        {
          width: boardSize,
          height: boardSize,
          borderColor: theme.borderStrong,
          backgroundColor: theme.cellDefault,
        },
      ]}
    >
      {Array.from({ length: 9 }, (_, r) => (
        <View key={r} style={styles.row}>
          {Array.from({ length: 9 }, (__, c) => {
            const idx = r * 9 + c;
            const value = board[idx]!;
            const isGiven = puzzle[idx] !== 0;
            const isHinted = hintedIndices.includes(idx);
            const isSelected = idx === selectedIndex;
            const isPeer =
              selectedIndex !== null &&
              (r === rowOf(selectedIndex) ||
                c === colOf(selectedIndex) ||
                boxOf(idx) === boxOf(selectedIndex));
            const isWrong = value !== 0 && value !== solution[idx];
            const isConflict = isWrong || conflicts.has(idx);

            let backgroundColor = theme.cellDefault;
            if (isSelected) backgroundColor = theme.cellSelected;
            else if (isConflict) backgroundColor = theme.cellConflictBg;
            else if (hintSet.has(idx)) backgroundColor = theme.accentSoft;
            else if (highlightSameDigit && selectedDigit !== 0 && value === selectedDigit)
              backgroundColor = theme.cellSameDigit;
            else if (isPeer) backgroundColor = theme.cellPeer;

            const color = isConflict
              ? theme.cellConflictText
              : isHinted
                ? theme.cellHintText
                : isGiven
                  ? theme.cellGivenText
                  : theme.cellUserText;

            return (
              <Cell
                key={idx}
                index={idx}
                value={value}
                notes={notes[idx]!.join('')}
                size={cellSize}
                color={color}
                noteColor={theme.textSecondary}
                backgroundColor={backgroundColor}
                borderColor={theme.cellBorder}
                isGiven={isGiven}
                isWrong={isWrong}
                isSelected={isSelected}
                onSelect={onSelectCell}
              />
            );
          })}
        </View>
      ))}
      {[3, 6].map((n) => (
        <React.Fragment key={n}>
          <View
            style={[styles.dividerV, { left: cellSize * n - 1, backgroundColor: theme.borderStrong }]}
          />
          <View
            style={[styles.dividerH, { top: cellSize * n - 1, backgroundColor: theme.borderStrong }]}
          />
        </React.Fragment>
      ))}
    </View>
  );
});

interface CellProps {
  index: number;
  value: number;
  /** Pencilled digits, e.g. "139" (a string keeps the memo comparison cheap and stable). */
  notes: string;
  size: number;
  color: string;
  noteColor: string;
  backgroundColor: string;
  borderColor: string;
  isGiven: boolean;
  isWrong: boolean;
  isSelected: boolean;
  onSelect: (index: number) => void;
}

const Cell = memo(function Cell({
  index,
  value,
  notes,
  size,
  color,
  noteColor,
  backgroundColor,
  borderColor,
  isGiven,
  isWrong,
  isSelected,
  onSelect,
}: CellProps) {
  const row = rowOf(index);
  const col = colOf(index);
  const content =
    value !== 0
      ? `${value}${isGiven ? ', given' : isWrong ? ', incorrect' : ''}`
      : notes
        ? `notes ${notes.split('').join(' ')}`
        : 'empty';

  return (
    <Pressable
      onPress={() => onSelect(index)}
      accessibilityRole="button"
      accessibilityLabel={`Row ${row + 1}, column ${col + 1}, ${content}`}
      accessibilityState={{ selected: isSelected }}
      style={[
        styles.cell,
        {
          width: size,
          height: size,
          backgroundColor,
          borderColor,
          borderRightWidth: col % 3 === 2 ? 0 : 1,
          borderBottomWidth: row % 3 === 2 ? 0 : 1,
        },
      ]}
    >
      {value !== 0 ? (
        // The board has a fixed size, so its digits scale with the cells, not the system font.
        <Text
          allowFontScaling={false}
          style={[
            styles.digit,
            { fontSize: Math.round(size * 0.61), fontWeight: isGiven ? '500' : '600', color },
          ]}
        >
          {value}
        </Text>
      ) : notes ? (
        <View style={styles.notesGrid}>
          {ALL_DIGITS.map((d) => (
            <Text
              key={d}
              allowFontScaling={false}
              style={[
                styles.noteDigit,
                {
                  fontSize: Math.max(8, Math.round(size * 0.24)),
                  lineHeight: Math.floor(size * 0.3),
                  color: noteColor,
                  opacity: notes.includes(String(d)) ? 1 : 0,
                },
              ]}
            >
              {d}
            </Text>
          ))}
        </View>
      ) : null}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  board: {
    borderWidth: BORDER,
    borderRadius: 4,
    overflow: 'hidden',
    alignSelf: 'center',
  },
  dividerV: {
    position: 'absolute',
    pointerEvents: 'none',
    top: 0,
    bottom: 0,
    width: 2,
  },
  dividerH: {
    position: 'absolute',
    pointerEvents: 'none',
    left: 0,
    right: 0,
    height: 2,
  },
  row: {
    flexDirection: 'row',
  },
  cell: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  digit: {
    includeFontPadding: false,
  },
  notesGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    width: '92%',
    height: '92%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  noteDigit: {
    width: '33.33%',
    textAlign: 'center',
    fontWeight: '600',
  },
});
