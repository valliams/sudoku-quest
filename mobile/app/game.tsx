import React, { useEffect } from 'react';
import { Modal, Pressable, StyleSheet, Text, useColorScheme, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { SudokuBoard } from '../src/features/game/SudokuBoard';
import { NumberPad } from '../src/features/game/NumberPad';
import { HintModal } from '../src/features/hints/HintModal';
import { MAX_LIVES } from '../src/domain/gameplay/types';
import { calculateGameXp } from '../src/domain/progression/xp';
import type { Difficulty } from '../src/domain/sudoku/types';
import { useGameStore } from '../src/state/gameStore';
import { resolveTheme } from '../src/shared/theme';
import { formatDuration } from '../src/shared/utils';

const DIFF_LABELS: Record<Difficulty, string> = {
  easy: 'Easy',
  medium: 'Medium',
  hard: 'Hard',
  expert: 'Expert',
  master: 'Master',
};

export default function GameScreen() {
  const router = useRouter();
  const systemScheme = useColorScheme();
  const {
    activeGame,
    selectedIndex,
    notesMode,
    settings,
    statistics,
    hintGate,
    pendingHintPreview,
    selectCell,
    toggleNotesMode,
    enterDigit,
    eraseSelectedCell,
    undo,
    redo,
    pause,
    resume,
    tick,
    openHintPreview,
    dismissHintPreview,
    applyPreviewedHint,
    watchRewardedAdForHint,
    startNewGame,
    startDailyChallenge,
  } = useGameStore();

  const theme = resolveTheme(settings.theme, systemScheme);
  const isDark = theme.mode === 'dark';

  useEffect(() => {
    if (!activeGame || activeGame.status !== 'active') return;
    const interval = setInterval(() => {
      void tick();
    }, 1000);
    return () => clearInterval(interval);
  }, [activeGame?.id, activeGame?.status, tick]);

  if (!activeGame) {
    return (
      <SafeAreaView style={[styles.empty, { backgroundColor: theme.background }]}>
        <Text style={styles.emptyEmoji}>🧩</Text>
        <Text style={[styles.emptyText, { color: theme.textSecondary }]}>No active game right now.</Text>
        <Pressable
          onPress={() => router.replace('/')}
          style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
        >
          <Text style={[styles.primaryBtnText, { color: theme.accentText }]}>Back Home</Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  const handleDigit = async (digit: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9) => {
    const result = await enterDigit(digit);
    if (!settings.hapticsEnabled) return;
    if (result === 'mistake' || result === 'failed') {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } else if (result === 'completed') {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } else if (result === 'ok') {
      void Haptics.selectionAsync();
    }
  };

  const handleRestart = () => {
    if (activeGame.isDailyChallenge) {
      void startDailyChallenge();
    } else {
      void startNewGame(activeGame.difficulty);
    }
  };

  const hintBadgeLabel =
    hintGate.status === 'free_available'
      ? '1'
      : hintGate.status === 'reward_available'
        ? `${hintGate.availableCredits}`
        : 'Ad';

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
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={({ pressed }) => [styles.headerIconBtn, { opacity: pressed ? 0.5 : 1 }]}
        >
          <Text style={[styles.backChevron, { color: theme.accent }]}>‹</Text>
        </Pressable>

        <View pointerEvents="none" style={styles.progressTitleWrap}>
          <Text style={[styles.progressTitle, { color: theme.text }]}>
            {solvedByPlayer}/{totalEmptyAtStart}
          </Text>
        </View>

        <View style={styles.headerActions}>
          <Pressable
            onPress={handleRestart}
            accessibilityRole="button"
            accessibilityLabel="New puzzle"
            style={({ pressed }) => [styles.headerIconBtn, { opacity: pressed ? 0.5 : 1 }]}
          >
            <Text style={[styles.headerGlyph, { color: theme.accent }]}>↻</Text>
          </Pressable>
          <Pressable
            onPress={() => (activeGame.status === 'paused' ? void resume() : void pause())}
            accessibilityRole="button"
            accessibilityLabel={activeGame.status === 'paused' ? 'Resume game' : 'Pause game'}
            style={({ pressed }) => [styles.headerIconBtn, { opacity: pressed ? 0.5 : 1 }]}
          >
            <Text style={[styles.headerGlyphSmall, { color: theme.accent }]}>
              {activeGame.status === 'paused' ? '▶' : '⏸'}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => router.push('/settings')}
            accessibilityRole="button"
            accessibilityLabel="Settings"
            style={({ pressed }) => [styles.headerIconBtn, { opacity: pressed ? 0.5 : 1 }]}
          >
            <Text style={[styles.headerGlyphSmall, { color: theme.accent }]}>⚙</Text>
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
      <View style={styles.playLayout}>
        {/* Crisp 4-Column Stat Strip */}
        <View style={styles.statsStrip}>
          <View style={styles.statCol}>
            <Text style={[styles.statLabel, { color: theme.textMuted }]}>Total XP</Text>
            <Text style={[styles.statValue, { color: theme.text }]}>
              🏆 {statistics.totalXp}
            </Text>
          </View>
          <View style={styles.statCol}>
            <Text style={[styles.statLabel, { color: theme.textMuted }]}>Difficulty</Text>
            <Text style={[styles.statValue, { color: theme.text }]}>
              {activeGame.isDailyChallenge ? 'Daily' : DIFF_LABELS[activeGame.difficulty]}
            </Text>
          </View>
          <View style={styles.statCol}>
            <Text style={[styles.statLabel, { color: theme.textMuted }]}>Time</Text>
            <Text style={[styles.statValue, styles.tabular, { color: theme.text }]}>
              {activeGame.status === 'paused' ? 'Paused' : formatDuration(activeGame.elapsedSeconds)}
            </Text>
          </View>
          <View style={[styles.statCol, { alignItems: 'flex-end' }]}>
            <Text style={[styles.statLabel, { color: theme.textMuted }]}>Mistakes</Text>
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
        <View style={styles.boardArea}>
          {activeGame.status === 'paused' ? (
            <View
              style={[
                styles.pausedCard,
                { backgroundColor: theme.background, borderColor: theme.border },
              ]}
            >
              <Text style={styles.pausedEmoji}>⏸</Text>
              <Text style={[styles.pausedTitle, { color: theme.text }]}>Game Paused</Text>
              <Text style={[styles.pausedSub, { color: theme.textSecondary }]}>
                Your board, notes, timer, and lives are safely saved.
              </Text>
              <Pressable
                onPress={() => void resume()}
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
          ) : (
            <SudokuBoard
              game={activeGame}
              selectedIndex={selectedIndex}
              highlightConflicts={settings.highlightConflicts}
              highlightSameDigit={settings.highlightSameDigit}
              hintHighlightIndices={pendingHintPreview?.highlightIndices}
              theme={theme}
              onSelectCell={selectCell}
            />
          )}
        </View>

        {/* Bottom Open-Canvas Controls & Number Strip */}
        <View style={styles.controlsArea}>
          {activeGame.status !== 'paused' ? (
            <NumberPad
              board={activeGame.board}
              notesMode={notesMode}
              canUndo={
                activeGame.undoStack.length > 0 &&
                !activeGame.undoStack[activeGame.undoStack.length - 1]?.wasHint
              }
              canRedo={activeGame.redoStack.length > 0}
              hintBadgeLabel={hintBadgeLabel}
              theme={theme}
              onDigit={(d) => void handleDigit(d)}
              onUndo={() => void undo()}
              onRedo={() => void redo()}
              onErase={() => void eraseSelectedCell()}
              onToggleNotes={toggleNotesMode}
              onHint={() => void openHintPreview()}
            />
          ) : null}
        </View>
      </View>

      <HintModal
        visible={pendingHintPreview !== null}
        hintGate={hintGate}
        hintPreview={pendingHintPreview}
        theme={theme}
        onDismiss={dismissHintPreview}
        onApplyHint={() => void applyPreviewedHint()}
        onWatchAd={() => void watchRewardedAdForHint()}
      />

      {/* Celebratory / Game Over Modal */}
      <Modal visible={isTerminal} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View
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
                  ⚡ +{earnedXp} XP Earned
                </Text>
              </View>
            ) : null}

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
                  ? 'Flawless run! Keep that streak burning.'
                  : 'Great solve! Ready for the next puzzle?'
                : 'You used all 3 lives. Try again and conquer it!'}
            </Text>

            <View style={styles.modalActions}>
              <Pressable
                onPress={() => router.replace('/')}
                style={[styles.secondaryBtn, { borderColor: theme.border }]}
              >
                <Text style={[styles.secondaryBtnText, { color: theme.textSecondary }]}>Home</Text>
              </Pressable>
              <Pressable
                onPress={handleRestart}
                style={[styles.primaryBtn, { flex: 1.4, backgroundColor: theme.accent }]}
              >
                <Text style={[styles.primaryBtnText, { color: '#FFFFFF' }]}>Play Again</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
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
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 20,
  },
  backChevron: {
    fontSize: 34,
    fontWeight: '300',
    marginTop: -4,
  },
  progressTitleWrap: {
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
  headerGlyph: {
    fontSize: 25,
    fontWeight: '500',
  },
  headerGlyphSmall: {
    fontSize: 19,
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
  pausedEmoji: { fontSize: 42, marginBottom: 4 },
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
