import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ALL_DIGITS, type Digit, type Grid } from '../../domain/sudoku/types';
import type { ThemePalette } from '../../shared/theme';

interface NumberPadProps {
  board: Grid;
  notesMode: boolean;
  canUndo: boolean;
  canRedo: boolean;
  hintBadgeLabel: string;
  theme: ThemePalette;
  onDigit: (digit: Digit) => void;
  onUndo: () => void;
  onRedo: () => void;
  onErase: () => void;
  onToggleNotes: () => void;
  onHint: () => void;
}

export function NumberPad({
  board,
  notesMode,
  canUndo,
  canRedo,
  hintBadgeLabel,
  theme,
  onDigit,
  onUndo,
  onRedo,
  onErase,
  onToggleNotes,
  onHint,
}: NumberPadProps) {
  const counts = new Array<number>(10).fill(0);
  for (const val of board) {
    if (val >= 1 && val <= 9) counts[val]!++;
  }

  return (
    <View style={styles.container}>
      {/* Clean Open-Canvas Action Bar */}
      <View style={styles.toolbar}>
        <ActionIconButton
          icon="↩"
          label="Undo"
          disabled={!canUndo}
          theme={theme}
          onPress={onUndo}
        />
        <ActionIconButton
          icon="↪"
          label="Redo"
          disabled={!canRedo}
          theme={theme}
          onPress={onRedo}
        />
        <ActionIconButton
          icon="⌫"
          label="Erase"
          theme={theme}
          onPress={onErase}
        />
        <ActionIconButton
          icon="✎"
          label="Notes"
          active={notesMode}
          badge={notesMode ? 'ON' : 'OFF'}
          badgeColor={notesMode ? theme.accent : theme.textMuted}
          theme={theme}
          onPress={onToggleNotes}
        />
        <ActionIconButton
          icon="💡"
          label="Hint"
          badge={hintBadgeLabel}
          badgeColor={theme.accent}
          theme={theme}
          onPress={onHint}
        />
      </View>

      {/* Spacious Full-Width Number Strip */}
      <View style={styles.digitsRow}>
        {ALL_DIGITS.map((d) => {
          const remaining = Math.max(0, 9 - counts[d]!);
          const exhausted = remaining === 0;
          return (
            <Pressable
              key={d}
              onPress={() => onDigit(d)}
              disabled={exhausted}
              accessibilityRole="button"
              accessibilityLabel={`Digit ${d}, ${remaining} remaining`}
              style={({ pressed }) => [
                styles.digitButton,
                {
                  backgroundColor: pressed && !exhausted ? theme.accentSoft : 'transparent',
                  opacity: exhausted ? 0.28 : 1,
                  transform: [{ scale: pressed && !exhausted ? 0.9 : 1 }],
                },
              ]}
            >
              <Text
                style={[
                  styles.digitText,
                  {
                    color: notesMode
                      ? theme.textSecondary
                      : exhausted
                        ? theme.textMuted
                        : theme.accent,
                  },
                ]}
              >
                {d}
              </Text>
              <Text
                style={[
                  styles.remainingText,
                  { color: exhausted ? theme.success : theme.textMuted },
                ]}
              >
                {exhausted ? '✓' : remaining}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {notesMode ? (
        <View style={[styles.notesHintPill, { backgroundColor: theme.accentSoft }]}>
          <Text style={[styles.notesHintText, { color: theme.accent }]}>
            ✎ Pencil Notes Mode — tap digits to toggle candidates
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function ActionIconButton({
  icon,
  label,
  active,
  disabled,
  badge,
  badgeColor,
  theme,
  onPress,
}: {
  icon: string;
  label: string;
  active?: boolean;
  disabled?: boolean;
  badge?: string;
  badgeColor?: string;
  theme: ThemePalette;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={badge ? `${label}, ${badge}` : label}
      style={({ pressed }) => [
        styles.actionBtn,
        {
          opacity: disabled ? 0.35 : pressed ? 0.65 : 1,
          transform: [{ scale: pressed && !disabled ? 0.92 : 1 }],
        },
      ]}
    >
      <View
        style={[
          styles.iconCircle,
          {
            backgroundColor: active ? theme.accentSoft : 'transparent',
          },
        ]}
      >
        <Text
          style={[
            styles.actionGlyph,
            { color: active ? theme.accent : theme.textSecondary },
          ]}
        >
          {icon}
        </Text>
        {badge ? (
          <View
            style={[
              styles.badgePill,
              { backgroundColor: badgeColor ?? theme.accent },
            ]}
          >
            <Text style={styles.badgeText}>{badge}</Text>
          </View>
        ) : null}
      </View>
      <Text
        numberOfLines={1}
        style={[
          styles.actionLabel,
          { color: active ? theme.accent : theme.textSecondary },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    gap: 14,
    paddingHorizontal: 8,
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
  },
  actionBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 4,
  },
  iconCircle: {
    width: 48,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  actionGlyph: {
    fontSize: 25,
    fontWeight: '500',
    includeFontPadding: false,
  },
  badgePill: {
    position: 'absolute',
    top: 0,
    right: -6,
    minWidth: 22,
    height: 17,
    borderRadius: 999,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.2,
  },
  actionLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  digitsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  digitButton: {
    flex: 1,
    height: 66,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  digitText: {
    fontSize: 33,
    fontWeight: '500',
    includeFontPadding: false,
  },
  remainingText: {
    fontSize: 10,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  notesHintPill: {
    alignSelf: 'center',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
  },
  notesHintText: {
    fontSize: 11,
    fontWeight: '700',
  },
});
