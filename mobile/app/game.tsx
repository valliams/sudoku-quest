import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useIsFocused, useRouter } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { useShallow } from 'zustand/react/shallow';
import { SudokuBoard } from '../src/features/game/SudokuBoard';
import { NumberPad } from '../src/features/game/NumberPad';
import { HintModal } from '../src/features/hints/HintModal';
import { MAX_LIVES } from '../src/domain/gameplay/types';
import { ACHIEVEMENT_CATALOG } from '../src/domain/progression/achievements';
import { resolvePlayableDifficulty } from '../src/domain/progression/unlocks';
import { calculateGameXp, computeLevelProgress } from '../src/domain/progression/xp';
import type { Digit } from '../src/domain/sudoku/types';
import { useGameStore } from '../src/state/gameStore';
import { DIFFICULTY_LABELS } from '../src/shared/difficulty';
import { showDialog } from '../src/shared/dialog';
import { useAppTheme } from '../src/shared/useAppTheme';
import { formatDuration } from '../src/shared/utils';

const MAX_BOARD_SIZE = 560;

// Actions never change identity, so they are read once instead of subscribed to.
const {
  selectCell,
  toggleNotesMode,
  enterDigit,
  eraseSelectedCell,
  undo,
  redo,
  pause,
  resume,
  tick,
  saveProgress,
  openHintPreview,
  dismissHint,
  applyPreviewedHint,
  watchRewardedAdForHint,
  startNewGame,
  startDailyChallenge,
} = useGameStore.getState();

const handleDigit = async (digit: Digit) => {
  const result = await enterDigit(digit);
  if (result === 'ignored' || !useGameStore.getState().settings.hapticsEnabled) return;
  try {
    if (result === 'ok') await Haptics.selectionAsync();
    else {
      await Haptics.notificationAsync(
        result === 'completed'
          ? Haptics.NotificationFeedbackType.Success
          : Haptics.NotificationFeedbackType.Error,
      );
    }
  } catch {
    // Not every device has a haptics engine.
  }
};
const onDigit = (digit: Digit) => void handleDigit(digit);
const onHint = () => void openHintPreview();

const handleApplyHint = async () => {
  const result = await applyPreviewedHint();
  if (!result.ok) showDialog('Hint not used', result.error ?? 'Please try again.');
};

export default function GameScreen() {
  const router = useRouter();
  const theme = useAppTheme();
  const isDark = theme.mode === 'dark';
  const isFocused = useIsFocused();
  const {
    activeGame,
    loading,
    selectedIndex,
    notesMode,
    settings,
    statistics,
    hintGate,
    pendingHintPreview,
    appliedHint,
    hintBusy,
    rewardedAdsAvailable,
    newAchievementIds,
    newDifficulties,
    saveFailed,
  } = useGameStore(
    useShallow((s) => ({
      activeGame: s.activeGame,
      loading: s.loading,
      selectedIndex: s.selectedIndex,
      notesMode: s.notesMode,
      settings: s.settings,
      statistics: s.statistics,
      hintGate: s.hintGate,
      pendingHintPreview: s.pendingHintPreview,
      appliedHint: s.appliedHint,
      hintBusy: s.hintBusy,
      rewardedAdsAvailable: s.rewardedAdsAvailable,
      newAchievementIds: s.newAchievementIds,
      newDifficulties: s.newDifficulties,
      saveFailed: s.saveFailed,
    })),
  );

  const [boardSize, setBoardSize] = useState(0);
  const onBoardAreaLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setBoardSize(Math.min(width - 12, height, MAX_BOARD_SIZE));
  }, []);

  // The clock runs only while the board is really in front of the player.
  const hintOpen = pendingHintPreview !== null || appliedHint !== null;
  const clockRunning = isFocused && !hintOpen && !loading && activeGame?.status === 'active';
  useEffect(() => {
    if (!clockRunning) return;
    const interval = setInterval(tick, 1000);
    return () => {
      clearInterval(interval);
      void saveProgress();
    };
  }, [clockRunning]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') pause();
    });
    return () => sub.remove();
  }, []);

  if (!activeGame) {
    return (
      <SafeAreaView style={[styles.empty, { backgroundColor: theme.background }]}>
        <Text style={styles.emptyEmoji}>🧩</Text>
        <Text style={[styles.emptyText, { color: theme.textSecondary }]}>No game in progress.</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.dismissTo('/')}
          style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
        >
          <Text style={[styles.primaryBtnText, { color: theme.accentText }]}>Back Home</Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  const isDaily = activeGame.isDailyChallenge;
  const goHome = () => {
    if (router.canDismiss()) router.dismissTo('/');
    else router.replace('/');
  };

  // Dailies (and games started before locks existed) can be harder than what is unlocked.
  const nextDifficulty = resolvePlayableDifficulty(
    activeGame.difficulty,
    computeLevelProgress(statistics.totalXp).level,
  );
  const newGameLabel =
    nextDifficulty === activeGame.difficulty ? 'New Game' : `Play ${DIFFICULTY_LABELS[nextDifficulty]}`;

  const playNext = async () => {
    // A failed daily can be retried; once solved it is done, so carry on with a regular game.
    const started =
      isDaily && activeGame.status === 'failed'
        ? await startDailyChallenge()
        : await startNewGame(nextDifficulty);
    if (!started) {
      showDialog('Could not start the puzzle', useGameStore.getState().lastError ?? 'Please try again.');
    }
  };

  const confirmNewPuzzle = () => {
    showDialog('Start a new puzzle?', 'This ends your current game.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'New Puzzle', style: 'destructive', onPress: () => void playNext() },
    ]);
  };

  const hintBadgeLabel =
    hintGate.status === 'free_available' ? '1' : `${hintGate.availableCredits}`;
  const newAchievements = ACHIEVEMENT_CATALOG.filter((a) => newAchievementIds.includes(a.id));

  const totalEmptyAtStart = activeGame.puzzle.reduce<number>(
    (sum, val) => (val === 0 ? sum + 1 : sum),
    0,
  );
  const solvedByPlayer = activeGame.board.reduce<number>(
    (sum, val, i) => (activeGame.puzzle[i] === 0 && val !== 0 && val === activeGame.solution[i] ? sum + 1 : sum),
    0,
  );

  const progressPct = totalEmptyAtStart > 0 ? Math.round((solvedByPlayer / totalEmptyAtStart) * 100) : 100;
  const isTerminal = activeGame.status === 'completed' || activeGame.status === 'failed';
  const earnedXp =
    activeGame.status === 'completed'
      ? calculateGameXp({
          difficulty: activeGame.difficulty,
          outcome: 'completed',
          mistakes: activeGame.mistakes,
          hintsUsed: activeGame.hintsUsed,
          isDailyChallenge: activeGame.isDailyChallenge,
        })
      : 0;

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.surface }]}>
      {/* Custom Native Top Bar */}
      <View style={styles.topBar}>
        <Pressable
          onPress={goHome}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={({ pressed }) => [styles.headerIconBtn, { opacity: pressed ? 0.5 : 1 }]}
        >
          <Ionicons name="chevron-back" size={26} color={theme.accent} />
        </Pressable>

        <View
          accessible
          accessibilityLabel={`${solvedByPlayer} of ${totalEmptyAtStart} cells solved`}
          style={styles.progressTitleWrap}
        >
          <Text maxFontSizeMultiplier={1.3} style={[styles.progressTitle, { color: theme.text }]}>
            {solvedByPlayer}/{totalEmptyAtStart}
          </Text>
        </View>

        <View style={styles.headerActions}>
          {isDaily ? null : (
            <Pressable
              onPress={confirmNewPuzzle}
              accessibilityRole="button"
              accessibilityLabel="New puzzle"
              style={({ pressed }) => [styles.headerIconBtn, { opacity: pressed ? 0.5 : 1 }]}
            >
              <Ionicons name="refresh" size={22} color={theme.accent} />
            </Pressable>
          )}
          <Pressable
            onPress={() => (activeGame.status === 'paused' ? resume() : pause())}
            accessibilityRole="button"
            accessibilityLabel={activeGame.status === 'paused' ? 'Resume game' : 'Pause game'}
            style={({ pressed }) => [styles.headerIconBtn, { opacity: pressed ? 0.5 : 1 }]}
          >
            <Ionicons
              name={activeGame.status === 'paused' ? 'play' : 'pause'}
              size={22}
              color={theme.accent}
            />
          </Pressable>
          <Pressable
            onPress={() => router.push('/settings')}
            accessibilityRole="button"
            accessibilityLabel="Settings"
            style={({ pressed }) => [styles.headerIconBtn, { opacity: pressed ? 0.5 : 1 }]}
          >
            <Ionicons name="settings-outline" size={22} color={theme.accent} />
          </Pressable>
        </View>
      </View>

      {/* Thin Full-Width Progress Line */}
      <View style={[styles.thinProgressTrack, { backgroundColor: theme.surfaceElevated }]}>
        <View
          style={[
            styles.thinProgressFill,
            { width: `${progressPct}%`, backgroundColor: theme.accent },
          ]}
        />
      </View>

      {/* Full-Height Balanced Play Area */}
      {saveFailed ? (
        <Text
          accessibilityRole="alert"
          style={[styles.saveWarning, { color: theme.danger, backgroundColor: theme.dangerSoft }]}
        >
          Progress could not be saved. Check that your device has free storage.
        </Text>
      ) : null}

      <View style={styles.playLayout}>
        {/* Crisp 4-Column Stat Strip */}
        <View style={styles.statsStrip}>
          <View style={styles.statCol}>
            <Text maxFontSizeMultiplier={1.2} style={[styles.statLabel, { color: theme.textMuted }]}>Total XP</Text>
            <Text maxFontSizeMultiplier={1.2} style={[styles.statValue, { color: theme.text }]}>
              {statistics.totalXp.toLocaleString()}
            </Text>
          </View>
          <View style={styles.statCol}>
            <Text maxFontSizeMultiplier={1.2} style={[styles.statLabel, { color: theme.textMuted }]}>Difficulty</Text>
            <Text maxFontSizeMultiplier={1.2} style={[styles.statValue, { color: theme.text }]}>
              {activeGame.isDailyChallenge ? 'Daily' : DIFFICULTY_LABELS[activeGame.difficulty]}
            </Text>
          </View>
          <View style={styles.statCol}>
            <Text maxFontSizeMultiplier={1.2} style={[styles.statLabel, { color: theme.textMuted }]}>Time</Text>
            <Text maxFontSizeMultiplier={1.2} style={[styles.statValue, styles.tabular, { color: theme.text }]}>
              {activeGame.status === 'paused' ? 'Paused' : formatDuration(activeGame.elapsedSeconds)}
            </Text>
          </View>
          <View style={[styles.statCol, { alignItems: 'flex-end' }]}>
            <Text maxFontSizeMultiplier={1.2} style={[styles.statLabel, { color: theme.textMuted }]}>Mistakes</Text>
            <Text
              style={[
                styles.statValue,
                styles.tabular,
                { color: activeGame.mistakes > 0 ? theme.danger : theme.text },
              ]}
            >
              {activeGame.mistakes}/{MAX_LIVES}
            </Text>
          </View>
        </View>

        {/* Center Edge-to-Edge Board */}
        <View style={styles.boardArea} onLayout={onBoardAreaLayout}>
          {activeGame.status === 'paused' ? (
            <View
              style={[
                styles.pausedCard,
                { backgroundColor: theme.background, borderColor: theme.border },
              ]}
            >
              <Ionicons name="pause-circle" size={52} color={theme.accent} />
              <Text style={[styles.pausedTitle, { color: theme.text }]}>Game Paused</Text>
              <Text style={[styles.pausedSub, { color: theme.textSecondary }]}>
                Your progress is saved.
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={resume}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  { backgroundColor: theme.accent, opacity: pressed ? 0.88 : 1 },
                ]}
              >
                <Text style={[styles.primaryBtnText, { color: theme.accentText }]}>
                  Resume Game
                </Text>
              </Pressable>
            </View>
          ) : boardSize > 0 ? (
            <SudokuBoard
              board={activeGame.board}
              puzzle={activeGame.puzzle}
              solution={activeGame.solution}
              notes={activeGame.notes}
              hintedIndices={activeGame.hintedIndices}
              maxSize={boardSize}
              selectedIndex={selectedIndex}
              highlightConflicts={settings.highlightConflicts}
              highlightSameDigit={settings.highlightSameDigit}
              hintHighlightIndices={appliedHint?.highlightIndices}
              theme={theme}
              onSelectCell={selectCell}
            />
          ) : null}
        </View>

        {/* Bottom Open-Canvas Controls & Number Strip */}
        <View style={styles.controlsArea}>
          {activeGame.status !== 'paused' ? (
            <NumberPad
              board={activeGame.board}
              solution={activeGame.solution}
              notesMode={notesMode}
              canUndo={activeGame.undoStack.length > 0}
              canRedo={activeGame.redoStack.length > 0}
              hintBadgeLabel={hintBadgeLabel}
              theme={theme}
              onDigit={onDigit}
              onUndo={undo}
              onRedo={redo}
              onErase={eraseSelectedCell}
              onToggleNotes={toggleNotesMode}
              onHint={onHint}
            />
          ) : null}
        </View>
      </View>

      <HintModal
        hintGate={hintGate}
        preview={pendingHintPreview}
        applied={isTerminal ? null : appliedHint}
        busy={hintBusy}
        canWatchAd={rewardedAdsAvailable}
        theme={theme}
        onDismiss={dismissHint}
        onApplyHint={() => void handleApplyHint()}
        onWatchAd={() => void watchRewardedAdForHint()}
      />

      {loading && !isTerminal ? (
        <View style={styles.loadingOverlay}>
          <ActivityIndicator size="large" color={theme.accentText} />
        </View>
      ) : null}

      {/* Celebratory / Game Over Modal */}
      <Modal
        visible={isTerminal && isFocused}
        transparent
        animationType="fade"
        onRequestClose={goHome}
      >
        <View style={styles.modalBackdrop}>
          <View
            accessibilityViewIsModal
            style={[
              styles.modalCard,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <Text style={styles.modalEmoji}>
              {activeGame.status === 'completed' ? '🎉' : '💔'}
            </Text>
            <Text
              style={[
                styles.modalTitle,
                { color: activeGame.status === 'completed' ? theme.text : theme.danger },
              ]}
            >
              {activeGame.status === 'completed' ? 'Puzzle Solved!' : 'Out of Lives'}
            </Text>

            {activeGame.status === 'completed' ? (
              <View style={[styles.xpBadge, { backgroundColor: isDark ? '#3B280D' : '#FEF3C7' }]}>
                <Text style={[styles.xpBadgeText, { color: isDark ? '#FDE68A' : '#92400E' }]}>
                  +{earnedXp} XP
                </Text>
              </View>
            ) : null}

            {newDifficulties.map((d) => (
              <Text key={d} style={[styles.achievement, { color: theme.success }]}>
                🔓 {DIFFICULTY_LABELS[d]} difficulty unlocked!
              </Text>
            ))}

            {newAchievements.map((a) => (
              <Text key={a.id} style={[styles.achievement, { color: theme.text }]}>
                🏅 Achievement unlocked: {a.title}
              </Text>
            ))}

            <View style={styles.modalStatsRow}>
              <View style={[styles.modalStat, { backgroundColor: theme.background }]}>
                <Text style={[styles.modalStatValue, styles.tabular, { color: theme.text }]}>
                  {formatDuration(activeGame.elapsedSeconds)}
                </Text>
                <Text style={[styles.modalStatLabel, { color: theme.textMuted }]}>Time</Text>
              </View>
              <View style={[styles.modalStat, { backgroundColor: theme.background }]}>
                <Text style={[styles.modalStatValue, styles.tabular, { color: theme.text }]}>
                  {activeGame.mistakes}/{MAX_LIVES}
                </Text>
                <Text style={[styles.modalStatLabel, { color: theme.textMuted }]}>Mistakes</Text>
              </View>
              <View style={[styles.modalStat, { backgroundColor: theme.background }]}>
                <Text style={[styles.modalStatValue, styles.tabular, { color: theme.text }]}>
                  {activeGame.hintsUsed}
                </Text>
                <Text style={[styles.modalStatLabel, { color: theme.textMuted }]}>Hints</Text>
              </View>
            </View>

            <Text style={[styles.modalBody, { color: theme.textSecondary }]}>
              {activeGame.status === 'completed'
                ? activeGame.mistakes === 0
                  ? 'Flawless! Not a single mistake.'
                  : 'Great solve! Ready for the next one?'
                : isDaily
                  ? 'That was your third mistake. You can try this challenge again.'
                  : 'That was your third mistake. A fresh puzzle is waiting.'}
            </Text>

            <View style={styles.modalActions}>
              <Pressable
                accessibilityRole="button"
                onPress={goHome}
                style={[styles.secondaryBtn, { borderColor: theme.border }]}
              >
                <Text style={[styles.secondaryBtnText, { color: theme.textSecondary }]}>Home</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={loading}
                onPress={() => void playNext()}
                style={[styles.primaryBtn, { flex: 1.4, backgroundColor: theme.accent }]}
              >
                {loading ? (
                  <ActivityIndicator color={theme.accentText} />
                ) : (
                  <Text style={[styles.primaryBtnText, { color: theme.accentText }]}>
                    {isDaily && activeGame.status === 'failed' ? 'Try Again' : newGameLabel}
                  </Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  loadingOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(10,16,28,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveWarning: { fontSize: 13, fontWeight: '600', textAlign: 'center', padding: 8 },
  safe: { flex: 1 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 24 },
  emptyEmoji: { fontSize: 44 },
  emptyText: { fontSize: 16, fontWeight: '500' },
  topBar: {
    height: 50,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
  },
  headerIconBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 20,
  },
  progressTitleWrap: {
    pointerEvents: 'none',
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  progressTitle: {
    fontSize: 18,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  thinProgressTrack: {
    height: 2.5,
    width: '100%',
  },
  thinProgressFill: {
    height: '100%',
  },
  playLayout: {
    flex: 1,
    justifyContent: 'space-between',
    paddingTop: 14,
    paddingBottom: 20,
  },
  statsStrip: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    maxWidth: 480,
    width: '100%',
    alignSelf: 'center',
  },
  statCol: {
    gap: 2,
  },
  statLabel: {
    fontSize: 11,
    fontWeight: '600',
  },
  statValue: {
    fontSize: 14,
    fontWeight: '700',
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
  boardArea: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 10,
  },
  controlsArea: {
    justifyContent: 'flex-end',
    paddingBottom: 6,
  },
  pausedCard: {
    width: '88%',
    maxWidth: 360,
    borderWidth: 1,
    borderRadius: 24,
    padding: 32,
    alignItems: 'center',
    gap: 10,
  },
  pausedTitle: { fontSize: 22, fontWeight: '800' },
  pausedSub: { fontSize: 14, textAlign: 'center', marginBottom: 10, lineHeight: 20 },
  primaryBtn: { borderRadius: 999, paddingVertical: 14, paddingHorizontal: 28, alignItems: 'center' },
  primaryBtnText: { fontSize: 16, fontWeight: '700' },
  secondaryBtn: {
    flex: 1,
    borderRadius: 999,
    borderWidth: 1,
    paddingVertical: 14,
    alignItems: 'center',
  },
  secondaryBtnText: { fontSize: 16, fontWeight: '600' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(10,16,28,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 28,
    borderWidth: 1,
    padding: 26,
    alignItems: 'center',
    gap: 12,
  },
  modalEmoji: { fontSize: 52 },
  modalTitle: { fontSize: 26, fontWeight: '800', textAlign: 'center' },
  achievement: { fontSize: 14, fontWeight: '600', textAlign: 'center' },
  xpBadge: { paddingHorizontal: 14, paddingVertical: 6, borderRadius: 999 },
  xpBadgeText: { fontSize: 14, fontWeight: '800' },
  modalStatsRow: { flexDirection: 'row', gap: 10, width: '100%', marginVertical: 2 },
  modalStat: {
    flex: 1,
    borderRadius: 16,
    paddingVertical: 12,
    alignItems: 'center',
    gap: 2,
  },
  modalStatValue: { fontSize: 16, fontWeight: '800' },
  modalStatLabel: { fontSize: 11, fontWeight: '600' },
  modalBody: { fontSize: 14, lineHeight: 20, textAlign: 'center' },
  modalActions: { flexDirection: 'row', gap: 10, marginTop: 8, width: '100%' },
});
