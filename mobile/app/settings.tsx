import React from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useShallow } from 'zustand/react/shallow';
import { useGameStore } from '../src/state/gameStore';
import type { ThemePalette } from '../src/shared/theme';
import { showDialog } from '../src/shared/dialog';
import { useAppTheme } from '../src/shared/useAppTheme';
import type { ThemePreference } from '../src/data/repositories/settingsRepository';

export default function SettingsScreen() {
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();
  const {
    player,
    settings,
    pendingSyncCount,
    updateSetting,
    resetLocalData,
    triggerSync,
    signOut,
    deleteCloudAccount,
  } = useGameStore(
    useShallow((s) => ({
      player: s.player,
      settings: s.settings,
      pendingSyncCount: s.pendingSyncCount,
      updateSetting: s.updateSetting,
      resetLocalData: s.resetLocalData,
      triggerSync: s.triggerSync,
      signOut: s.signOut,
      deleteCloudAccount: s.deleteCloudAccount,
    })),
  );
  const isLinked = player?.accountStatus === 'linked';

  const handleReset = () => {
    showDialog(
      'Reset all progress?',
      isLinked
        ? 'This deletes the games, statistics and achievements on this device, including results that have not synced yet. Your cloud account is not affected.'
        : 'This permanently deletes your games, statistics and achievements. It cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Reset', style: 'destructive', onPress: () => void resetLocalData() },
      ],
    );
  };

  const runAccountAction = async (action: () => Promise<void>) => {
    try {
      await action();
    } catch {
      showDialog('Something went wrong', 'Check your connection and try again.');
    }
  };

  const handleDeleteAccount = () => {
    showDialog(
      'Delete cloud account?',
      'This revokes all sessions and requests deletion of your cloud account data. Local guest gameplay can still continue on this device.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete Account', style: 'destructive', onPress: () => void runAccountAction(deleteCloudAccount) },
      ],
    );
  };

  return (
    <ScrollView
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 20 }]}
    >
      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[styles.section, { color: theme.textMuted }]}>APPEARANCE</Text>
        <View style={styles.themeRow}>
          {(['system', 'light', 'dark'] as ThemePreference[]).map((opt) => {
            const active = settings.theme === opt;
            return (
              <Pressable
                key={opt}
                accessibilityRole="radio"
                accessibilityState={{ checked: active }}
                onPress={() => void updateSetting('theme', opt)}
                style={[
                  styles.themeChip,
                  {
                    backgroundColor: active ? theme.accent : theme.surfaceElevated,
                    borderColor: active ? theme.accent : theme.border,
                  },
                ]}
              >
                <Text style={{ color: active ? theme.accentText : theme.textSecondary, fontWeight: '600' }}>
                  {opt.charAt(0).toUpperCase() + opt.slice(1)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[styles.section, { color: theme.textMuted }]}>GAMEPLAY</Text>
        <ToggleRow
          label="Auto-clean notes"
          value={settings.autoCleanNotes}
          onChange={(v) => void updateSetting('autoCleanNotes', v)}
          theme={theme}
        />
        <ToggleRow
          label="Highlight conflicts"
          value={settings.highlightConflicts}
          onChange={(v) => void updateSetting('highlightConflicts', v)}
          theme={theme}
        />
        <ToggleRow
          label="Highlight matching digits"
          value={settings.highlightSameDigit}
          onChange={(v) => void updateSetting('highlightSameDigit', v)}
          theme={theme}
        />
        <ToggleRow
          label="Haptic feedback"
          value={settings.hapticsEnabled}
          onChange={(v) => void updateSetting('hapticsEnabled', v)}
          theme={theme}
        />
      </View>

      {isLinked ? (
        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.section, { color: theme.textMuted }]}>ACCOUNT</Text>
          <Text style={[styles.info, { color: theme.text }]}>Signed in</Text>
          <Text style={[styles.subInfo, { color: theme.textSecondary }]}>
            {pendingSyncCount > 0
              ? `${pendingSyncCount} updates waiting to sync`
              : 'Your progress is backed up'}
          </Text>
          <ActionButton
            label="Sync Now"
            color={theme.accent}
            borderColor={theme.accent}
            onPress={() => void triggerSync()}
          />
          <ActionButton
            label="Sign Out"
            color={theme.text}
            borderColor={theme.border}
            onPress={() => void runAccountAction(signOut)}
          />
          <ActionButton
            label="Delete Account"
            color={theme.danger}
            borderColor={theme.danger}
            onPress={handleDeleteAccount}
          />
        </View>
      ) : null}

      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[styles.section, { color: theme.textMuted }]}>DATA</Text>
        {isLinked ? null : (
          <Text style={[styles.subInfo, { color: theme.textSecondary }]}>
            Your progress is stored only on this device.
          </Text>
        )}
        <ActionButton
          label="Reset Progress"
          color={theme.danger}
          borderColor={theme.danger}
          onPress={handleReset}
        />
      </View>
    </ScrollView>
  );
}

function ActionButton({
  label,
  color,
  borderColor,
  onPress,
}: {
  label: string;
  color: string;
  borderColor: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.btn, { borderColor, opacity: pressed ? 0.6 : 1 }]}
    >
      <Text style={{ color, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

function ToggleRow({
  label,
  value,
  onChange,
  theme,
}: {
  label: string;
  value: boolean;
  onChange: (value: boolean) => void;
  theme: ThemePalette;
}) {
  return (
    <View style={styles.toggleRow}>
      <Text style={{ color: theme.text, fontSize: 15, flexShrink: 1 }}>{label}</Text>
      <Switch
        accessibilityLabel={label}
        value={value}
        onValueChange={onChange}
        trackColor={{ true: theme.accent }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, gap: 14, maxWidth: 520, width: '100%', alignSelf: 'center' },
  card: { borderRadius: 16, borderWidth: 1, padding: 16, gap: 12 },
  section: { fontSize: 11, fontWeight: '700', letterSpacing: 1 },
  themeRow: { flexDirection: 'row', gap: 8 },
  themeChip: { flex: 1, paddingVertical: 10, borderRadius: 10, borderWidth: 1, alignItems: 'center' },
  toggleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 4 },
  info: { fontSize: 15, fontWeight: '600' },
  subInfo: { fontSize: 13, lineHeight: 19 },
  btn: { borderWidth: 1, borderRadius: 10, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
});
