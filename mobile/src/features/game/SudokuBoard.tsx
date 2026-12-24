import React, { useMemo } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { boxOf, colOf, findConflictIndices, rowOf } from '../../domain/sudoku/grid';
import type { ActiveGameState } from '../../domain/gameplay/types';
import type { Digit } from '../../domain/sudoku/types';
import type { ThemePalette } from '../../shared/theme';

interface SudokuBoardProps {
  game: ActiveGameState;
  selectedIndex: number | null;
  highlightConflicts: boolean;
  highlightSameDigit: boolean;
  hintHighlightIndices?: number[];
  theme: ThemePalette;
  onSelectCell: (index: number) => void;
}

export function SudokuBoard({
  game,
  selectedIndex,
  highlightConflicts,
  highlightSameDigit,
  hintHighlightIndices = [],
  theme,
  onSelectCell,
}: SudokuBoardProps) {
  const { width } = useWindowDimensions();
  const boardSize = Math.min(width - 12, 468);
  const cellSize = Math.floor(boardSize / 9);
  const actualBoardSize = cellSize * 9;

  const conflicts = useMemo(
    () => (highlightConflicts ? findConflictIndices(game.board) : new Set<number>()),
    [game.board, highlightConflicts],
  );

  const hintSet = useMemo(() => new Set(hintHighlightIndices), [hintHighlightIndices]);
  const selectedDigit = selectedIndex !== null ? game.board[selectedIndex] : 0;
  const selectedRow = selectedIndex !== null ? rowOf(selectedIndex) : -1;
  const selectedCol = selectedIndex !== null ? colOf(selectedIndex) : -1;
  const selectedBox = selectedIndex !== null ? boxOf(selectedIndex) : -1;

  return (
    <View
      style={[
        styles.board,
        {
          width: actualBoardSize + 4,
          height: actualBoardSize + 4,
          borderColor: theme.borderStrong,
          backgroundColor: theme.cellDefault,
        },
      ]}
      accessibilityLabel="Sudoku board"
    >
      {Array.from({ length: 9 }, (_, r) => (
        <View key={r} style={styles.row}>
          {Array.from({ length: 9 }, (__, c) => {
            const idx = r * 9 + c;
            const value = game.board[idx]!;
            const isGiven = game.puzzle[idx] !== 0;
            const isHinted = game.hintedIndices.includes(idx);
            const isSelected = idx === selectedIndex;
            const isPeer =
              selectedIndex !== null &&
              !isSelected &&
              (r === selectedRow || c === selectedCol || boxOf(idx) === selectedBox);
            const isSameDigit =
              highlightSameDigit && selectedDigit !== 0 && value === selectedDigit && !isSelected;
            const isConflict =
              conflicts.has(idx) || (value !== 0 && !isGiven && value !== game.solution[idx]);
            const isHintHighlight = hintSet.has(idx);

            let backgroundColor = theme.cellDefault;
            if (isSelected) backgroundColor = theme.cellSelected;
            else if (isConflict) backgroundColor = theme.cellConflictBg;
            else if (isHintHighlight) backgroundColor = theme.accentSoft;
            else if (isSameDigit) backgroundColor = theme.cellSameDigit;
            else if (isPeer) backgroundColor = theme.cellPeer;

            const textColor = isConflict
              ? theme.cellConflictText
              : isHinted
                ? theme.cellHintText
                : isGiven
                  ? theme.cellGivenText
                  : theme.cellUserText;

            const borderRightWidth = c < 8 && c !== 2 && c !== 5 ? 1 : 0;
            const borderBottomWidth = r < 8 && r !== 2 && r !== 5 ? 1 : 0;
            const notes = game.notes[idx]!;

            return (
              <Pressable
                key={idx}
                onPress={() => onSelectCell(idx)}
                accessibilityRole="button"
                accessibilityLabel={`Row ${r + 1}, Column ${c + 1}${value ? `, value ${value}` : ', empty'}`}
                style={[
                  styles.cell,
                  {
                    width: cellSize,
                    height: cellSize,
                    backgroundColor,
                    borderRightWidth,
                    borderBottomWidth,
                    borderRightColor: theme.cellBorder,
                    borderBottomColor: theme.cellBorder,
                  },
                ]}
              >
                {value !== 0 ? (
                  <Text
                    style={[
                      styles.digit,
                      {
                        fontSize: Math.round(cellSize * 0.61),
                        fontWeight: isGiven ? '500' : '600',
                        color: textColor,
                      },
                    ]}
                  >
                    {value}
                  </Text>
                ) : notes.length > 0 ? (
                  <View style={styles.notesGrid}>
                    {([1, 2, 3, 4, 5, 6, 7, 8, 9] as Digit[]).map((d) => (
                      <Text
                        key={d}
                        style={[
                          styles.noteDigit,
                          {
                            fontSize: Math.max(9, Math.round(cellSize * 0.24)),
                            color: notes.includes(d) ? theme.textSecondary : 'transparent',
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
          })}
        </View>
      ))}
      <View
        pointerEvents="none"
        style={[styles.dividerV, { left: cellSize * 3 - 1, backgroundColor: theme.borderStrong }]}
      />
      <View
        pointerEvents="none"
        style={[styles.dividerV, { left: cellSize * 6 - 1, backgroundColor: theme.borderStrong }]}
      />
      <View
        pointerEvents="none"
        style={[styles.dividerH, { top: cellSize * 3 - 1, backgroundColor: theme.borderStrong }]}
      />
      <View
        pointerEvents="none"
        style={[styles.dividerH, { top: cellSize * 6 - 1, backgroundColor: theme.borderStrong }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  board: {
    borderWidth: 2,
    borderRadius: 4,
    overflow: 'hidden',
    alignSelf: 'center',
  },
  dividerV: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 2,
  },
  dividerH: {
    position: 'absolute',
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
