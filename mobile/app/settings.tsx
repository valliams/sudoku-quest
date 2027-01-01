import React from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useShallow } from 'zustand/react/shallow';
import { AccountSection } from '../src/features/account/AccountSection';
import { ActionRow, Section, ToggleRow } from '../src/features/settings/SettingsRows';
import { useGameStore } from '../src/state/gameStore';
import { showDialog } from '../src/shared/dialog';
import { useAppTheme } from '../src/shared/useAppTheme';
import type { ThemePreference } from '../src/data/repositories/settingsRepository';

const THEMES: readonly { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

export default function SettingsScreen() {
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();
  const { isLinked, settings, updateSetting, resetLocalData } = useGameStore(
    useShallow((s) => ({
      isLinked: s.player?.accountStatus === 'linked',
      settings: s.settings,
      updateSetting: s.updateSetting,
      resetLocalData: s.resetLocalData,
    })),
  );

  const handleReset = () => {
    showDialog(
      'Reset all progress?',
      'This deletes the games, statistics and achievements on this device, and locks difficulties again. Progress that was never backed up to an account cannot be recovered.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Reset', style: 'destructive', onPress: () => void resetLocalData() },
      ],
    );
  };

  return (
    <ScrollView
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 28 }]}
    >
      <AccountSection theme={theme} />

      <Section title="Appearance" theme={theme}>
        <View accessibilityRole="radiogroup" accessibilityLabel="Theme" style={styles.themes}>
          {THEMES.map(({ value, label }) => {
            const active = settings.theme === value;
            return (
              <Pressable
                key={value}
                accessibilityRole="radio"
                accessibilityState={{ checked: active }}
                onPress={() => void updateSetting('theme', value)}
                style={[styles.theme, { backgroundColor: active ? theme.accent : theme.surfaceElevated }]}
              >
                <Text style={[styles.themeText, { color: active ? theme.accentText : theme.textSecondary }]}>
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </Section>

      <Section title="Gameplay" theme={theme}>
        <ToggleRow
          first
          label="Auto-clean notes"
          description="Placing a digit removes it from the notes it rules out."
          value={settings.autoCleanNotes}
          onChange={(v) => void updateSetting('autoCleanNotes', v)}
          theme={theme}
        />
        <ToggleRow
          label="Highlight conflicts"
          description="Mark digits that clash in a row, column, or box."
          value={settings.highlightConflicts}
          onChange={(v) => void updateSetting('highlightConflicts', v)}
          theme={theme}
        />
        <ToggleRow
          label="Highlight matching digits"
          description="Show every copy of the selected digit."
          value={settings.highlightSameDigit}
          onChange={(v) => void updateSetting('highlightSameDigit', v)}
          theme={theme}
        />
        {Platform.OS === 'web' ? null : (
          <ToggleRow
            label="Haptic feedback"
            description="Vibrate lightly when you place a digit."
            value={settings.hapticsEnabled}
            onChange={(v) => void updateSetting('hapticsEnabled', v)}
            theme={theme}
          />
        )}
      </Section>

      {/* A linked device would download its games again, so resetting only makes sense signed out. */}
      {isLinked ? null : (
        <Section title="Data" footer="New progress is saved only on this device." theme={theme}>
          <ActionRow first label="Reset Progress" color={theme.danger} theme={theme} onPress={handleReset} />
        </Section>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, gap: 24, maxWidth: 540, width: '100%', alignSelf: 'center' },
  themes: { flexDirection: 'row', gap: 8, padding: 12 },
  theme: { flex: 1, minHeight: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  themeText: { fontSize: 15, fontWeight: '600' },
});
