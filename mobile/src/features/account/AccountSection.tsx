import React, { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useShallow } from 'zustand/react/shallow';
import { ApiError } from '../../services/api/apiClient';
import type { ProviderCredential } from '../../services/auth/types';
import { SIGN_IN_ENABLED } from '../../shared/config';
import { showDialog } from '../../shared/dialog';
import type { ThemePalette } from '../../shared/theme';
import { formatTimeAgo } from '../../shared/utils';
import { useGameStore } from '../../state/gameStore';
import { ActionRow, Section } from '../settings/SettingsRows';
import { SignInButtons } from './SignInButtons';

type Busy = 'sign_in' | 'sign_out' | 'delete' | null;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function signInErrorMessage(err: unknown): string {
  if (!(err instanceof ApiError)) return 'The server could not be reached. Check your connection and try again.';
  if (err.code === 'PROVIDER_NOT_CONFIGURED') return 'This sign-in method is not set up on the server.';
  if (err.status === 401) return 'The sign-in was not accepted. Please try again.';
  return 'The server had a problem. Please try again in a moment.';
}

export function AccountSection({ theme }: { theme: ThemePalette }) {
  const { player, pendingSyncCount, syncStatus, lastSyncAt, triggerSync, signIn, signOut, deleteCloudAccount } =
    useGameStore(
      useShallow((s) => ({
        player: s.player,
        pendingSyncCount: s.pendingSyncCount,
        syncStatus: s.syncStatus,
        lastSyncAt: s.lastSyncAt,
        triggerSync: s.triggerSync,
        signIn: s.signIn,
        signOut: s.signOut,
        deleteCloudAccount: s.deleteCloudAccount,
      })),
    );
  const [busy, setBusy] = useState<Busy>(null);

  const isLinked = player?.accountStatus === 'linked';
  const sessionEnded = isLinked && syncStatus === 'signed_out';

  const run = async (kind: Exclude<Busy, null>, action: () => Promise<void>, describe: (err: unknown) => string) => {
    if (busy) return;
    setBusy(kind);
    try {
      await action();
    } catch (err) {
      showDialog('Something went wrong', describe(err));
    } finally {
      setBusy(null);
    }
  };

  const handleCredential = (credential: ProviderCredential) =>
    void run('sign_in', () => signIn(credential), signInErrorMessage);

  const handleSignOut = () =>
    showDialog(
      'Sign out?',
      'Your progress stays on this device and in your account. New games are backed up again after you sign in.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Sign Out',
          onPress: () => void run('sign_out', signOut, () => 'Could not sign out. Please try again.'),
        },
      ],
    );

  const handleDelete = () =>
    showDialog(
      'Delete your account?',
      'This permanently deletes your account and everything backed up to it. The progress on this device is kept, and you can keep playing without an account.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete Account',
          style: 'destructive',
          onPress: () =>
            void run('delete', deleteCloudAccount, () => 'Your account was not deleted. Check your connection and try again.'),
        },
      ],
    );

  if (!isLinked && !SIGN_IN_ENABLED) {
    if (!__DEV__) return null;
    return (
      <Section title="Account" theme={theme}>
        <Text style={[styles.note, { color: theme.textSecondary }]}>
          Sign-in is not set up yet. Add your Google or Apple settings to mobile/.env (see mobile/.env.example).
          Only development builds show this message.
        </Text>
      </Section>
    );
  }

  const signInBlock = (
    <View style={styles.signIn}>
      <SignInButtons
        theme={theme}
        disabled={busy !== null}
        onCredential={handleCredential}
        onError={(message) => showDialog('Could not sign in', message)}
      />
      {busy === 'sign_in' ? (
        <View style={styles.progress}>
          <ActivityIndicator color={theme.accent} />
          <Text style={{ color: theme.textSecondary }}>Signing in and syncing…</Text>
        </View>
      ) : null}
    </View>
  );

  if (!isLinked) {
    return (
      <Section title="Account" theme={theme}>
        <Text style={[styles.note, { color: theme.textSecondary }]}>
          Sign in to back up your progress and continue on another device. It is optional: everything also works
          without an account.
        </Text>
        {signInBlock}
      </Section>
    );
  }

  const waiting = pendingSyncCount > 0 ? `${plural(pendingSyncCount, 'update')} waiting to sync` : null;
  const status = sessionEnded
    ? 'Your session has ended. Sign in again to keep backing up.'
    : syncStatus === 'syncing'
      ? 'Syncing…'
      : syncStatus === 'failed'
        ? `Could not sync${waiting ? `: ${waiting}` : ''}. It is retried automatically.`
        : (waiting ?? (lastSyncAt ? `Backed up ${formatTimeAgo(lastSyncAt)}` : 'Not backed up yet'));
  const attention = sessionEnded || syncStatus === 'failed';

  return (
    <Section title="Account" theme={theme}>
      <View style={styles.profile}>
        <View style={[styles.avatar, { backgroundColor: theme.accentSoft }]}>
          <Ionicons name={attention ? 'cloud-offline-outline' : 'cloud-done-outline'} size={22} color={theme.accent} />
        </View>
        <View style={styles.profileText}>
          <Text style={[styles.name, { color: theme.text }]}>{player?.displayName ?? 'Signed in'}</Text>
          <Text style={[styles.status, { color: attention ? theme.warning : theme.textSecondary }]}>{status}</Text>
        </View>
      </View>
      {sessionEnded ? (
        SIGN_IN_ENABLED ? signInBlock : null
      ) : (
        <ActionRow
          label="Sync Now"
          theme={theme}
          color={theme.accent}
          disabled={busy !== null || syncStatus === 'syncing'}
          onPress={() => void triggerSync(true)}
        />
      )}
      <ActionRow
        label={busy === 'sign_out' ? 'Signing Out…' : 'Sign Out'}
        theme={theme}
        disabled={busy !== null}
        onPress={handleSignOut}
      />
      {sessionEnded ? null : (
        <ActionRow
          label={busy === 'delete' ? 'Deleting…' : 'Delete Account'}
          theme={theme}
          color={theme.danger}
          disabled={busy !== null}
          onPress={handleDelete}
        />
      )}
    </Section>
  );
}

const styles = StyleSheet.create({
  note: { fontSize: 14, lineHeight: 20, paddingHorizontal: 16, paddingVertical: 14 },
  signIn: { paddingHorizontal: 16, paddingBottom: 16, gap: 12 },
  progress: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  profile: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16 },
  avatar: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  profileText: { flex: 1, gap: 2 },
  name: { fontSize: 16, fontWeight: '700' },
  status: { fontSize: 13, lineHeight: 18 },
});
