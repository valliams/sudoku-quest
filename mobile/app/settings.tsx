import React from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Switch, Text, useColorScheme, View } from 'react-native';
import { useGameStore } from '../src/state/gameStore';
import { resolveTheme } from '../src/shared/theme';
import type { ThemePreference } from '../src/data/repositories/settingsRepository';

export default function SettingsScreen() {
  const systemScheme = useColorScheme();
  const {
    player,
    settings,
    pendingSyncCount,
    updateSetting,
    resetLocalData,
    triggerSync,
    signOut,
    deleteCloudAccount,
  } = useGameStore();
  const theme = resolveTheme(settings.theme, systemScheme);

  const handleReset = () => {
    Alert.alert(
      'Reset local data?',
      'This deletes your local active game, history, and cached statistics on this device. Cloud-synced records are not removed.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Reset', style: 'destructive', onPress: () => void resetLocalData() },
      ],
    );
  };

  const handleDeleteAccount = () => {
    Alert.alert(
      'Delete cloud account?',
      'This revokes all sessions and requests deletion of your cloud account data. Local guest gameplay can still continue on this device.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete Account', style: 'destructive', onPress: () => void deleteCloudAccount() },
      ],
    );
  };

  return (
    <ScrollView
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={styles.content}
    >
      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[styles.section, { color: theme.textMuted }]}>APPEARANCE</Text>
        <View style={styles.themeRow}>
          {(['system', 'light', 'dark'] as ThemePreference[]).map((opt) => {
            const active = settings.theme === opt;
            return (
              <Pressable
                key={opt}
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
        <ToggleRow
          label="Sound effects"
          value={settings.soundEnabled}
          onChange={(v) => void updateSetting('soundEnabled', v)}
          theme={theme}
        />
      </View>

      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[styles.section, { color: theme.textMuted }]}>ACCOUNT & SYNC</Text>
        <Text style={[styles.info, { color: theme.text }]}>
          Status: {player?.accountStatus === 'linked' ? 'Signed in (Cloud Sync Active)' : 'Guest (Local Only)'}
        </Text>
        <Text style={[styles.subInfo, { color: theme.textSecondary }]}>
          Pending sync events: {pendingSyncCount}
        </Text>
        {player?.accountStatus === 'linked' ? (
          <>
            <Pressable
              onPress={() => void triggerSync()}
              style={[styles.btn, { borderColor: theme.accent, backgroundColor: theme.accentSoft }]}
            >
              <Text style={{ color: theme.accent, fontWeight: '700' }}>Sync Now</Text>
            </Pressable>
            <Pressable onPress={() => void signOut()} style={[styles.btn, { borderColor: theme.border }]}>
              <Text style={{ color: theme.text, fontWeight: '600' }}>Sign Out</Text>
            </Pressable>
            <Pressable onPress={handleDeleteAccount} style={[styles.btn, { borderColor: theme.danger }]}>
              <Text style={{ color: theme.danger, fontWeight: '600' }}>Delete Cloud Account</Text>
            </Pressable>
          </>
        ) : (
          <Text style={[styles.subInfo, { color: theme.textSecondary }]}>
            Optional Google and Apple sign-in is configured in development/store builds with your OAuth client IDs. You can always play offline as a guest.
          </Text>
        )}
      </View>

      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[styles.section, { color: theme.textMuted }]}>DATA</Text>
        <Pressable onPress={handleReset} style={[styles.btn, { borderColor: theme.danger }]}>
          <Text style={{ color: theme.danger, fontWeight: '600' }}>Reset Local Data</Text>
        </Pressable>
      </View>
    </ScrollView>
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
  theme: ReturnType<typeof resolveTheme>;
}) {
  return (
    <View style={styles.toggleRow}>
      <Text style={{ color: theme.text, fontSize: 15 }}>{label}</Text>
      <Switch value={value} onValueChange={onChange} />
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
  btn: { borderWidth: 1, borderRadius: 10, paddingVertical: 11, alignItems: 'center' },
});
