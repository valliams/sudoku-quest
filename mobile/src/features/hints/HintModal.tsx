import React from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import type { HintGateState } from '../../domain/gameplay/types';
import type { HintStep } from '../../domain/sudoku/types';
import type { ThemePalette } from '../../shared/theme';

interface HintModalProps {
  visible: boolean;
  hintGate: HintGateState;
  hintPreview: HintStep | null;
  theme: ThemePalette;
  onDismiss: () => void;
  onApplyHint: () => void;
  onWatchAd: () => void;
}

export function HintModal({
  visible,
  hintGate,
  hintPreview,
  theme,
  onDismiss,
  onApplyHint,
  onWatchAd,
}: HintModalProps) {
  const canApply = hintGate.status === 'free_available' || hintGate.status === 'reward_available';
  const isBusy =
    hintGate.status === 'ad_loading' ||
    hintGate.status === 'ad_showing' ||
    hintGate.status === 'pending_verification';

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onDismiss}>
      <View style={styles.backdrop}>
        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.badge, { color: theme.accent }]}>
            {hintGate.status === 'free_available'
              ? 'DAILY FREE HINT'
              : hintGate.status === 'reward_available'
                ? 'VERIFIED REWARD HINT'
                : hintGate.status === 'pending_verification'
                  ? 'VERIFYING REWARD'
                  : 'HINT'}
          </Text>

          {hintPreview && canApply ? (
            <>
              <Text style={[styles.title, { color: theme.text }]}>{hintPreview.title}</Text>
              <Text style={[styles.body, { color: theme.textSecondary }]}>
                {hintPreview.explanation}
              </Text>
              <Text style={[styles.note, { color: theme.textMuted }]}>
                Hint is consumed only when you tap Apply Hint.
              </Text>
            </>
          ) : isBusy ? (
            <View style={styles.busyRow}>
              <ActivityIndicator color={theme.accent} />
              <Text style={[styles.body, { color: theme.textSecondary }]}>
                {hintGate.message ?? 'Processing rewarded ad verification…'}
              </Text>
            </View>
          ) : (
            <>
              <Text style={[styles.title, { color: theme.text }]}>Daily free hint used</Text>
              <Text style={[styles.body, { color: theme.textSecondary }]}>
                {hintGate.message ??
                  'Watch a short rewarded video to unlock one extra hint. Rewards are granted after server verification.'}
              </Text>
              {hintGate.nextResetAt ? (
                <Text style={[styles.note, { color: theme.textMuted }]}>
                  Next free hint resets at {hintGate.nextResetAt.replace('T', ' ').slice(0, 16)} UTC.
                </Text>
              ) : null}
            </>
          )}

          <View style={styles.actions}>
            <Pressable
              onPress={onDismiss}
              style={[styles.secondaryBtn, { borderColor: theme.border }]}
            >
              <Text style={[styles.secondaryText, { color: theme.textSecondary }]}>Close</Text>
            </Pressable>

            {canApply ? (
              <Pressable
                onPress={onApplyHint}
                style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
              >
                <Text style={[styles.primaryText, { color: theme.accentText }]}>Apply Hint</Text>
              </Pressable>
            ) : !isBusy ? (
              <Pressable
                onPress={onWatchAd}
                style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
              >
                <Text style={[styles.primaryText, { color: theme.accentText }]}>Watch Ad</Text>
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
  card: {
    width: '100%',
    maxWidth: 380,
    borderRadius: 16,
    borderWidth: 1,
    padding: 22,
    gap: 10,
  },
  badge: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
  },
  body: {
    fontSize: 15,
    lineHeight: 22,
  },
  note: {
    fontSize: 12,
    lineHeight: 17,
  },
  busyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 8,
  },
  secondaryBtn: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  secondaryText: {
    fontSize: 15,
    fontWeight: '600',
  },
  primaryBtn: {
    flex: 1.4,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  primaryText: {
    fontSize: 15,
    fontWeight: '700',
  },
});
