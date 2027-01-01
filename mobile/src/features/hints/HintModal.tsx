import React from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import type { HintGateState } from '../../domain/gameplay/types';
import type { HintStep } from '../../domain/sudoku/types';
import type { ThemePalette } from '../../shared/theme';
import { formatTimeUntil } from '../../shared/utils';

interface HintModalProps {
  hintGate: HintGateState;
  /** Next hint, not yet placed. Its answer stays hidden until the player spends a hint on it. */
  preview: HintStep | null;
  /** Hint that was just placed. */
  applied: HintStep | null;
  busy: boolean;
  canWatchAd: boolean;
  theme: ThemePalette;
  onDismiss: () => void;
  onApplyHint: () => void;
  onWatchAd: () => void;
}

export function HintModal({
  hintGate,
  preview,
  applied,
  busy,
  canWatchAd,
  theme,
  onDismiss,
  onApplyHint,
  onWatchAd,
}: HintModalProps) {
  const { status } = hintGate;
  const canApply = status === 'free_available' || status === 'reward_available';
  const adInProgress =
    status === 'ad_loading' || status === 'ad_showing' || status === 'pending_verification';

  let title: string;
  let body: string;
  let primary: { label: string; onPress: () => void } | null = null;

  if (applied) {
    title = applied.title;
    body = applied.explanation;
    primary = { label: 'Got It', onPress: onDismiss };
  } else if (canApply) {
    title = status === 'free_available' ? 'Use your free hint?' : 'Use a hint?';
    body =
      preview?.title === 'Fix Incorrect Cell'
        ? 'This corrects a wrong digit on your board.'
        : 'This places one digit for you and explains the logic behind it.';
    if (status === 'reward_available') {
      body += ` Extra hints left: ${hintGate.availableCredits}.`;
    }
    primary = { label: 'Use Hint', onPress: onApplyHint };
  } else {
    title = "You've used today's hint";
    body = hintGate.nextResetAt
      ? `Your next free hint arrives in ${formatTimeUntil(hintGate.nextResetAt)}.`
      : 'You get a new free hint every day.';
    if (canWatchAd) {
      body = hintGate.message ?? `${body} Or watch a short video to get one now.`;
      primary = { label: 'Watch Video', onPress: onWatchAd };
    }
  }

  return (
    <Modal
      visible={preview !== null || applied !== null}
      transparent
      animationType="fade"
      onRequestClose={onDismiss}
    >
      <View style={styles.backdrop}>
        <View
          accessibilityViewIsModal
          style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
        >
          {adInProgress && !applied ? (
            <View style={styles.busyRow}>
              <ActivityIndicator color={theme.accent} />
              <Text style={[styles.body, styles.flex, { color: theme.textSecondary }]}>
                {hintGate.message ?? 'Loading…'}
              </Text>
            </View>
          ) : (
            <>
              <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>
                {title}
              </Text>
              <Text style={[styles.body, { color: theme.textSecondary }]}>{body}</Text>
            </>
          )}

          <View style={styles.actions}>
            {applied ? null : (
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={onDismiss}
                style={[styles.button, { borderColor: theme.border }]}
              >
                <Text style={[styles.buttonText, { color: theme.textSecondary }]}>Close</Text>
              </Pressable>
            )}
            {primary && (applied || !adInProgress) ? (
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={primary.onPress}
                style={[
                  styles.button,
                  { borderColor: theme.accent, backgroundColor: theme.accent, opacity: busy ? 0.6 : 1 },
                ]}
              >
                <Text style={[styles.buttonText, { color: theme.accentText }]}>{primary.label}</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  card: { width: '100%', maxWidth: 380, borderRadius: 24, borderWidth: 1, padding: 22, gap: 10 },
  title: { fontSize: 20, fontWeight: '700' },
  body: { fontSize: 15, lineHeight: 22 },
  flex: { flex: 1 },
  busyRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 8 },
  button: {
    flex: 1,
    minHeight: 48,
    borderWidth: 1,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: { fontSize: 15, fontWeight: '700' },
});
