import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { DIFFICULTIES } from '../../src/domain/sudoku/types';
import { computeLevelProgress } from '../../src/domain/progression/xp';
import { useGameStore } from '../../src/state/gameStore';
import { useAppTheme } from '../../src/shared/useAppTheme';
import { DIFFICULTY_LABELS } from '../../src/shared/difficulty';
import { formatDuration } from '../../src/shared/utils';

export default function StatisticsScreen() {
  const statistics = useGameStore((s) => s.statistics);
  const theme = useAppTheme();
  const level = computeLevelProgress(statistics.totalXp);

  return (
    <ScrollView
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={styles.content}
    >
      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[styles.cardLabel, { color: theme.textMuted }]}>PROGRESSION</Text>
        <Text style={[styles.levelTitle, { color: theme.text }]}>
          Level {level.level} · {level.totalXp} XP
        </Text>
        <View style={[styles.barTrack, { backgroundColor: theme.surfaceElevated }]}>
          <View
            style={[
              styles.barFill,
              { width: `${Math.round(level.progressRatio * 100)}%`, backgroundColor: theme.accent },
            ]}
          />
        </View>
        <View style={styles.summaryGrid}>
          <StatTile label="Played" value={String(statistics.gamesStarted)} theme={theme} />
          <StatTile label="Solved" value={String(statistics.gamesCompleted)} theme={theme} />
          <StatTile label="Win Rate" value={`${Math.round(statistics.winRate * 100)}%`} theme={theme} />
          <StatTile label="Failed" value={String(statistics.gamesFailed)} theme={theme} />
          <StatTile label="Abandoned" value={String(statistics.gamesAbandoned)} theme={theme} />
          <StatTile label="Play Time" value={formatDuration(statistics.totalPlaySeconds)} theme={theme} />
          <StatTile label="Hints Used" value={String(statistics.totalHintsUsed)} theme={theme} />
          <StatTile label="Streak" value={`${statistics.currentStreak}d`} theme={theme} />
          <StatTile label="Best Streak" value={`${statistics.longestStreak}d`} theme={theme} />
        </View>
      </View>

      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[styles.cardLabel, { color: theme.textMuted }]}>BY DIFFICULTY</Text>
        {DIFFICULTIES.map((d) => {
          const b = statistics.byDifficulty[d];
          return (
            <View key={d} style={[styles.diffRow, { borderBottomColor: theme.border }]}>
              <Text style={[styles.diffName, { color: theme.text }]}>
                {DIFFICULTY_LABELS[d]}
              </Text>
              <Text style={[styles.diffMeta, { color: theme.textSecondary }]}>
                {b.completed}/{b.played} won · Best{' '}
                {b.bestTimeSeconds !== null ? formatDuration(b.bestTimeSeconds) : '—'}
              </Text>
            </View>
          );
        })}
      </View>
    </ScrollView>
  );
}

function StatTile({ label, value, theme }: { label: string; value: string; theme: ReturnType<typeof useAppTheme> }) {
  return (
    <View style={styles.tile}>
      <Text style={[styles.tileValue, { color: theme.text }]}>{value}</Text>
      <Text style={[styles.tileLabel, { color: theme.textSecondary }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, gap: 14, maxWidth: 520, width: '100%', alignSelf: 'center' },
  card: { borderRadius: 16, borderWidth: 1, padding: 16, gap: 12 },
  cardLabel: { fontSize: 11, fontWeight: '700', letterSpacing: 1 },
  levelTitle: { fontSize: 20, fontWeight: '700' },
  barTrack: { height: 8, borderRadius: 4, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 4 },
  summaryGrid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 12 },
  tile: { width: '33.33%' },
  tileValue: { fontSize: 20, fontWeight: '700' },
  tileLabel: { fontSize: 12, marginTop: 2 },
  diffRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  diffName: { fontSize: 15, fontWeight: '600' },
  diffMeta: { fontSize: 13 },
});
