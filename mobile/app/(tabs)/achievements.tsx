import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { ACHIEVEMENT_CATALOG } from '../../src/domain/progression/achievements';
import { useGameStore } from '../../src/state/gameStore';
import { useAppTheme } from '../../src/shared/useAppTheme';

export default function AchievementsScreen() {
  const unlockedAchievementIds = useGameStore((s) => s.unlockedAchievementIds);
  const theme = useAppTheme();
  const unlockedSet = new Set(unlockedAchievementIds);

  return (
    <ScrollView
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={styles.content}
    >
      <Text style={[styles.summary, { color: theme.textSecondary }]}>
        {unlockedSet.size} of {ACHIEVEMENT_CATALOG.length} unlocked
      </Text>
      {ACHIEVEMENT_CATALOG.map((item) => {
        const unlocked = unlockedSet.has(item.id);
        return (
          <View
            key={item.id}
            style={[
              styles.card,
              {
                backgroundColor: theme.surface,
                borderColor: unlocked ? theme.success : theme.border,
              },
            ]}
          >
            <View style={styles.row}>
              <Text style={[styles.title, { color: theme.text }]}>{item.title}</Text>
              <Text style={[styles.status, { color: unlocked ? theme.success : theme.textMuted }]}>
                {unlocked ? 'Unlocked' : 'Locked'}
              </Text>
            </View>
            <Text style={[styles.desc, { color: theme.textSecondary }]}>{item.description}</Text>
          </View>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, gap: 12, maxWidth: 520, width: '100%', alignSelf: 'center' },
  summary: { fontSize: 13, marginBottom: 4 },
  card: { borderRadius: 14, borderWidth: 1, padding: 16, gap: 4 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontSize: 16, fontWeight: '700' },
  status: { fontSize: 12, fontWeight: '700' },
  desc: { fontSize: 14, lineHeight: 20 },
});
