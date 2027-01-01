import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { Leaderboard } from '../../services/api/apiClient';
import type { ThemePalette } from '../../shared/theme';

const MEDALS = ['🥇', '🥈', '🥉'];

export function Board({ board, theme }: { board: Leaderboard; theme: ThemePalette }) {
  return (
    <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      {board.entries.map((entry, i) => {
        const gap = i > 0 && entry.rank > board.entries[i - 1]!.rank + 1;
        const medal = entry.trophies > 0 ? MEDALS[entry.rank - 1] : undefined;
        return (
          <React.Fragment key={entry.rank}>
            {gap ? <Text style={[styles.gap, { color: theme.textMuted }]}>• • •</Text> : null}
            <View
              accessible
              accessibilityLabel={`Rank ${entry.rank}, ${entry.isMe ? 'you, ' : ''}${entry.nickname}, ${entry.trophies} trophies`}
              style={[
                styles.row,
                i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                entry.isMe && { backgroundColor: theme.accentSoft },
              ]}
            >
              <Text style={[medal ? styles.medal : styles.rank, { color: theme.textSecondary }]}>
                {medal ?? entry.rank}
              </Text>
              <Text numberOfLines={1} style={[styles.name, { color: theme.text, fontWeight: entry.isMe ? '700' : '500' }]}>
                {entry.nickname}
                {entry.isMe ? ' (you)' : ''}
              </Text>
              <Text style={[styles.trophies, { color: theme.text }]}>{entry.trophies.toLocaleString()} 🏆</Text>
            </View>
          </React.Fragment>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 18, borderWidth: 1, overflow: 'hidden' },
  row: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14 },
  rank: { width: 34, textAlign: 'center', fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] },
  medal: { width: 34, textAlign: 'center', fontSize: 20 },
  name: { flex: 1, fontSize: 15 },
  trophies: { fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] },
  gap: { textAlign: 'center', paddingVertical: 6, fontSize: 12 },
});
