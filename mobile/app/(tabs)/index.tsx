import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Redirect, useFocusEffect, useRouter } from 'expo-router';
import { useShallow } from 'zustand/react/shallow';
import { DIFFICULTIES, type Difficulty } from '../../src/domain/sudoku/types';
import {
  BASE_XP_BY_DIFFICULTY,
  computeLevelProgress,
  DAILY_CHALLENGE_BONUS_XP,
  xpForLevel,
} from '../../src/domain/progression/xp';
import {
  isDifficultyUnlocked,
  resolvePlayableDifficulty,
  UNLOCK_LEVEL_BY_DIFFICULTY,
} from '../../src/domain/progression/unlocks';
import { ACHIEVEMENT_CATALOG } from '../../src/domain/progression/achievements';
import { utcDateString } from '../../src/domain/gameplay/hintMachine';
import { getDailyStatus, useGameStore } from '../../src/state/gameStore';
import { DIFFICULTY_LABELS } from '../../src/shared/difficulty';
import { showDialog } from '../../src/shared/dialog';
import { useAppTheme } from '../../src/shared/useAppTheme';
import { formatDayLabel, formatDuration } from '../../src/shared/utils';

const DIFFICULTY_META: Record<Difficulty, { emoji: string; desc: string }> = {
  easy: { emoji: '🌱', desc: 'Relaxed warm-up' },
  medium: { emoji: '⚡', desc: 'Balanced classic' },
  hard: { emoji: '🔥', desc: 'Sharp deduction' },
  expert: { emoji: '💎', desc: 'Deep logic test' },
  master: { emoji: '👑', desc: 'Peak challenge' },
};

const DAILY_LABEL = { new: 'Play', in_progress: 'Resume', completed: 'Solved ✓' } as const;

export default function HomeScreen() {
  const router = useRouter();
  const theme = useAppTheme();
  const {
    initialized,
    loading,
    lastError,
    onboarded,
    inProgressGames,
    completedGames,
    statistics,
    unlockedAchievementIds,
    hintGate,
    bootstrap,
    refresh,
    startNewGame,
    startDailyChallenge,
    openGame,
  } = useGameStore(
    useShallow((s) => ({
      initialized: s.initialized,
      loading: s.loading,
      lastError: s.lastError,
      onboarded: s.settings.onboardingCompleted,
      inProgressGames: s.inProgressGames,
      completedGames: s.completedGames,
      statistics: s.statistics,
      unlockedAchievementIds: s.unlockedAchievementIds,
      hintGate: s.hintGate,
      bootstrap: s.bootstrap,
      refresh: s.refresh,
      startNewGame: s.startNewGame,
      startDailyChallenge: s.startDailyChallenge,
      openGame: s.openGame,
    })),
  );
  const isDark = theme.mode === 'dark';
  const [pickerVisible, setPickerVisible] = useState(false);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  const levelInfo = computeLevelProgress(statistics.totalXp);
  const xpRemaining = Math.max(0, levelInfo.nextLevelXp - levelInfo.currentLevelXp);
  const nextUnlock = DIFFICULTIES.find((d) => !isDifficultyUnlocked(d, levelInfo.level));
  const nextUnlockText = !nextUnlock
    ? ''
    : UNLOCK_LEVEL_BY_DIFFICULTY[nextUnlock] === levelInfo.level + 1
      ? ` · Unlocks ${DIFFICULTY_LABELS[nextUnlock]}`
      : ` · ${DIFFICULTY_LABELS[nextUnlock]} at Level ${UNLOCK_LEVEL_BY_DIFFICULTY[nextUnlock]}`;
  const quickDifficulty = resolvePlayableDifficulty('medium', levelInfo.level);
  const masterUnlocked = isDifficultyUnlocked('master', levelInfo.level);
  const progressPct = Math.round(levelInfo.progressRatio * 100);

  const today = utcDateString();
  const dailyStatus = getDailyStatus(inProgressGames, completedGames, today);
  // The daily card resumes the daily challenge, so "Continue" prefers the regular game.
  const regularGame = inProgressGames.find((g) => !g.isDailyChallenge);
  const resumable = regularGame ?? inProgressGames[0];

  const play = async (start: () => Promise<boolean>) => {
    if (await start()) router.push('/game');
    else {
      const error = useGameStore.getState().lastError;
      if (error) showDialog('Could not start the puzzle', error);
    }
  };

  const continueGame = (id: string) => {
    if (openGame(id)) router.push('/game');
  };

  const handleSelectDifficulty = (difficulty: Difficulty) => {
    setPickerVisible(false);
    if (loading) return;
    if (!isDifficultyUnlocked(difficulty, levelInfo.level)) {
      const unlockLevel = UNLOCK_LEVEL_BY_DIFFICULTY[difficulty];
      const xpNeeded = xpForLevel(unlockLevel) - levelInfo.totalXp;
      showDialog(
        `${DIFFICULTY_LABELS[difficulty]} is locked`,
        `Reach Level ${unlockLevel} to unlock it. You are at Level ${levelInfo.level} with ${xpNeeded.toLocaleString()} XP to go.`,
      );
      return;
    }
    if (!regularGame) {
      void play(() => startNewGame(difficulty));
      return;
    }
    showDialog(
      'Start a new game?',
      `Your unfinished ${DIFFICULTY_LABELS[regularGame.difficulty]} game will be ended.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Continue Current Game', onPress: () => continueGame(regularGame.id) },
        {
          text: 'Start New Game',
          style: 'destructive',
          onPress: () => void play(() => startNewGame(difficulty)),
        },
      ],
    );
  };

  const handleDaily = () => {
    if (loading) return;
    if (dailyStatus === 'completed') {
      showDialog('Daily challenge solved', 'Nice work! A new challenge arrives at 00:00 UTC.');
      return;
    }
    void play(startDailyChallenge);
  };

  if (!initialized) {
    if (lastError && !loading) {
      return (
        <SafeAreaView style={[styles.center, { backgroundColor: theme.background, padding: 28, gap: 14 }]}>
          <Text style={styles.errorEmoji}>⚠️</Text>
          <Text style={[styles.errorTitle, { color: theme.danger }]}>Unable to start Sudoku Quest</Text>
          <Text style={[styles.errorSub, { color: theme.textSecondary }]}>{lastError}</Text>
          <Pressable
            onPress={() => void bootstrap()}
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.continueBtn,
              { backgroundColor: theme.accent, paddingHorizontal: 36, opacity: pressed ? 0.88 : 1 },
            ]}
          >
            <Text style={styles.continueTitle}>Retry</Text>
          </Pressable>
        </SafeAreaView>
      );
    }
    return (
      <SafeAreaView style={[styles.center, { backgroundColor: theme.background, gap: 16 }]}>
        <Image
          source={require('../../assets/logo.png')}
          style={styles.loadingLogo}
          resizeMode="contain"
          accessibilityLabel="Sudoku Quest logo"
        />
        <ActivityIndicator size="large" color={theme.accent} />
      </SafeAreaView>
    );
  }

  if (!onboarded) return <Redirect href="/onboarding" />;

  return (
    <SafeAreaView
      edges={['top', 'left', 'right']}
      style={[styles.safe, { backgroundColor: theme.background }]}
    >
      {/* Top Header */}
      <View style={styles.header}>
        <View style={styles.brandRow}>
          <Image
            source={require('../../assets/logo.png')}
            style={styles.headerLogo}
            resizeMode="contain"
            accessibilityLabel="Sudoku Quest logo"
          />
          <Text style={[styles.brand, { color: theme.text }]}>Sudoku Quest</Text>
        </View>
        <Pressable
          onPress={() => router.navigate('/statistics')}
          accessibilityRole="button"
          accessibilityLabel={`Current streak ${statistics.currentStreak} days`}
          style={({ pressed }) => [styles.streakBadge, { opacity: pressed ? 0.7 : 1 }]}
        >
          <Text style={styles.streakFlame}>🔥</Text>
          <Text style={[styles.streakNum, { color: theme.text }]}>
            {statistics.currentStreak}
          </Text>
        </Pressable>
      </View>

      {/* Full-Height Balanced Canvas */}
      <ScrollView
        contentContainerStyle={styles.body}
        showsVerticalScrollIndicator={false}
        alwaysBounceVertical={false}
      >
        {/* Featured Horizontal Challenge Cards */}
        <View style={styles.carouselWrap}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.carouselContent}
            decelerationRate="fast"
            snapToInterval={208}
          >
            {/* Card 1: Daily Challenge */}
            <Pressable
              onPress={handleDaily}
              accessibilityRole="button"
              accessibilityLabel={`Daily challenge, ${formatDayLabel(today)}, ${DAILY_LABEL[dailyStatus]}`}
              style={({ pressed }) => [
                styles.heroCard,
                {
                  backgroundColor: isDark ? '#1D4ED8' : '#2E7CF6',
                  transform: [{ scale: pressed ? 0.97 : 1 }],
                },
              ]}
            >
              <View style={[styles.cardGlowTop, { backgroundColor: 'rgba(255,255,255,0.16)' }]} />
              <View style={styles.cardTopMeta}>
                <View style={styles.cardTimeChip}>
                  <Text style={styles.cardTimeText}>+{DAILY_CHALLENGE_BONUS_XP} XP</Text>
                </View>
              </View>
              <Text style={styles.cardHeroEmoji}>🧩</Text>
              <Text style={styles.cardKicker}>DAILY CHALLENGE</Text>
              <Text style={styles.cardTitle}>{formatDayLabel(today)}</Text>
              <View style={styles.cardPlayPill}>
                <Text style={[styles.cardPlayText, { color: '#2563EB' }]}>
                  {DAILY_LABEL[dailyStatus]}
                </Text>
              </View>
            </Pressable>

            {/* Card 2: Quick Quest */}
            <Pressable
              onPress={() => handleSelectDifficulty(quickDifficulty)}
              accessibilityRole="button"
              accessibilityLabel={`Quick quest, ${DIFFICULTY_LABELS[quickDifficulty]}, play`}
              style={({ pressed }) => [
                styles.heroCard,
                {
                  backgroundColor: isDark ? '#C26D10' : '#EA8B2C',
                  transform: [{ scale: pressed ? 0.97 : 1 }],
                },
              ]}
            >
              <View style={[styles.cardGlowTop, { backgroundColor: 'rgba(255,255,255,0.18)' }]} />
              <View style={styles.cardTopMeta}>
                <View style={styles.cardTimeChip}>
                  <Text style={styles.cardTimeText}>+{BASE_XP_BY_DIFFICULTY[quickDifficulty]} XP</Text>
                </View>
              </View>
              <Text style={styles.cardHeroEmoji}>⚡</Text>
              <Text style={styles.cardKicker}>QUICK QUEST</Text>
              <Text style={styles.cardTitle}>{DIFFICULTY_LABELS[quickDifficulty]} Run</Text>
              <View style={styles.cardPlayPill}>
                <Text style={[styles.cardPlayText, { color: '#C26D10' }]}>Play</Text>
              </View>
            </Pressable>

            {/* Card 3: Master Quest */}
            <Pressable
              onPress={() => handleSelectDifficulty('master')}
              accessibilityRole="button"
              accessibilityLabel={
                masterUnlocked
                  ? 'Master quest, play'
                  : `Master quest, locked, unlocks at Level ${UNLOCK_LEVEL_BY_DIFFICULTY.master}`
              }
              style={({ pressed }) => [
                styles.heroCard,
                {
                  backgroundColor: isDark ? '#6D28D9' : '#7C3AED',
                  transform: [{ scale: pressed ? 0.97 : 1 }],
                },
              ]}
            >
              <View style={[styles.cardGlowTop, { backgroundColor: 'rgba(255,255,255,0.15)' }]} />
              <View style={styles.cardTopMeta}>
                <View style={styles.cardTimeChip}>
                  <Text style={styles.cardTimeText}>+{BASE_XP_BY_DIFFICULTY.master} XP</Text>
                </View>
              </View>
              <Text style={styles.cardHeroEmoji}>👑</Text>
              <Text style={styles.cardKicker}>MASTER QUEST</Text>
              <Text style={styles.cardTitle}>Peak Logic</Text>
              <View style={styles.cardPlayPill}>
                <Text style={[styles.cardPlayText, { color: '#6D28D9' }]}>
                  {masterUnlocked ? 'Play' : `🔒 Level ${UNLOCK_LEVEL_BY_DIFFICULTY.master}`}
                </Text>
              </View>
            </Pressable>
          </ScrollView>
        </View>

        {/* Airy Centerpiece Hero Stats */}
        <View style={styles.heroCenter}>
          <Text style={[styles.heroEyebrow, { color: theme.textSecondary }]}>
            Level {levelInfo.level}
          </Text>
          <View style={styles.heroScoreRow}>
            <Text style={styles.heroTrophy}>🏆</Text>
            <Text style={[styles.heroScore, { color: theme.text }]}>
              {statistics.totalXp.toLocaleString()} XP
            </Text>
          </View>

          <View style={styles.heroProgressWrap}>
            <View style={[styles.heroProgressTrack, { backgroundColor: theme.surfaceElevated }]}>
              <View
                style={[
                  styles.heroProgressFill,
                  {
                    width: `${Math.max(progressPct, statistics.totalXp > 0 ? 6 : 0)}%`,
                    backgroundColor: theme.accent,
                  },
                ]}
              />
            </View>
            <Text style={[styles.heroProgressCaption, { color: theme.textMuted }]}>
              {xpRemaining} XP to Level {levelInfo.level + 1}
              {nextUnlockText}
            </Text>
          </View>

          <View style={styles.microPillsRow}>
            <View style={[styles.microPill, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <Text style={[styles.microPillText, { color: theme.textSecondary }]}>
                ✅ {statistics.gamesCompleted} Solved
              </Text>
            </View>
            <View style={[styles.microPill, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <Text style={[styles.microPillText, { color: theme.textSecondary }]}>
                💡 {hintGate.status === 'free_available'
                  ? '1 Free Hint'
                  : hintGate.availableCredits > 0
                    ? `${hintGate.availableCredits} Hints`
                    : 'Hint used today'}
              </Text>
            </View>
            <View style={[styles.microPill, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <Text style={[styles.microPillText, { color: theme.textSecondary }]}>
                🏅 {unlockedAchievementIds.length}/{ACHIEVEMENT_CATALOG.length}
              </Text>
            </View>
          </View>
        </View>

        {/* Bottom Primary Action Dock */}
        <View style={styles.actionDock}>
          {resumable ? (
            <Pressable
              onPress={() => continueGame(resumable.id)}
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.continueBtn,
                {
                  backgroundColor: theme.accent,
                  transform: [{ scale: pressed ? 0.98 : 1 }],
                },
              ]}
            >
              <Text style={styles.continueTitle}>Continue Game</Text>
              <Text style={styles.continueSub}>
                {resumable.isDailyChallenge ? 'Daily' : DIFFICULTY_LABELS[resumable.difficulty]} ·{' '}
                {formatDuration(resumable.elapsedSeconds)} · {resumable.livesRemaining} ❤️
              </Text>
            </Pressable>
          ) : null}

          <View style={styles.newGameWrap}>
            <Pressable
              onPress={() => setPickerVisible(true)}
              disabled={loading}
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.newGameBtn,
                {
                  backgroundColor: theme.surface,
                  borderColor: theme.border,
                  opacity: loading ? 0.7 : 1,
                  transform: [{ scale: pressed ? 0.98 : 1 }],
                },
              ]}
            >
              <Text style={[styles.newGameText, { color: theme.accent }]}>
                {loading ? 'Generating Puzzle…' : 'New Game'}
              </Text>
            </Pressable>
          </View>
        </View>
      </ScrollView>

      {/* Sleek Bottom-Sheet Difficulty Picker */}
      <Modal
        visible={pickerVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setPickerVisible(false)}
      >
        <View style={styles.sheetBackdrop}>
          {/* Siblings, not nested: a pressable wrapper would hide the rows from screen readers. */}
          <Pressable
            style={StyleSheet.absoluteFill}
            accessibilityRole="button"
            accessibilityLabel="Close"
            onPress={() => setPickerVisible(false)}
          />
          <View
            accessibilityViewIsModal
            style={[
              styles.sheetCard,
              { backgroundColor: theme.surface },
            ]}
          >
            <View style={[styles.sheetHandle, { backgroundColor: theme.border }]} />
            <Text style={[styles.sheetTitle, { color: theme.text }]}>Choose Difficulty</Text>

            <View style={styles.sheetList}>
              {DIFFICULTIES.map((d) => {
                const meta = DIFFICULTY_META[d];
                const unlocked = isDifficultyUnlocked(d, levelInfo.level);
                const desc = unlocked
                  ? meta.desc
                  : `Unlocks at Level ${UNLOCK_LEVEL_BY_DIFFICULTY[d]}`;
                return (
                  <Pressable
                    key={d}
                    onPress={() => handleSelectDifficulty(d)}
                    disabled={!unlocked}
                    accessibilityRole="button"
                    accessibilityLabel={`${DIFFICULTY_LABELS[d]}, ${unlocked ? '' : 'locked, '}${desc}, ${BASE_XP_BY_DIFFICULTY[d]} XP`}
                    style={({ pressed }) => [
                      styles.sheetRow,
                      {
                        borderBottomColor: theme.border,
                        backgroundColor: pressed ? theme.background : 'transparent',
                      },
                    ]}
                  >
                    <View style={styles.sheetRowLeft}>
                      <Text style={styles.sheetEmoji}>{unlocked ? meta.emoji : '🔒'}</Text>
                      <View>
                        <Text
                          style={[
                            styles.sheetRowTitle,
                            { color: unlocked ? theme.accent : theme.textMuted },
                          ]}
                        >
                          {DIFFICULTY_LABELS[d]}
                        </Text>
                        <Text style={[styles.sheetRowSub, { color: theme.textMuted }]}>
                          {desc}
                        </Text>
                      </View>
                    </View>
                    <Text
                      style={[
                        styles.sheetXp,
                        { color: unlocked ? theme.textSecondary : theme.textMuted },
                      ]}
                    >
                      +{BASE_XP_BY_DIFFICULTY[d]} XP
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Pressable
              onPress={() => {
                setPickerVisible(false);
                router.push('/onboarding');
              }}
              accessibilityRole="button"
              style={styles.sheetHelpLink}
            >
              <Text style={[styles.sheetHelpText, { color: theme.textSecondary }]}>
                How to play
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  loadingLogo: { width: 108, height: 108, borderRadius: 24 },
  errorEmoji: { fontSize: 44 },
  errorTitle: { fontSize: 20, fontWeight: '800', textAlign: 'center' },
  errorSub: { fontSize: 14, textAlign: 'center', lineHeight: 20 },
  header: {
    height: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  headerLogo: {
    width: 34,
    height: 34,
    borderRadius: 8,
  },
  brand: {
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  streakBadge: {
    minWidth: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 3,
  },
  streakFlame: { fontSize: 20 },
  streakNum: { fontSize: 18, fontWeight: '800', fontVariant: ['tabular-nums'] },
  body: {
    flexGrow: 1,
    gap: 24,
    justifyContent: 'space-between',
    paddingTop: 10,
    paddingBottom: 22,
  },
  carouselWrap: {
    width: '100%',
  },
  carouselContent: {
    paddingHorizontal: 18,
    gap: 14,
    paddingVertical: 6,
  },
  heroCard: {
    width: 194,
    height: 228,
    borderRadius: 24,
    padding: 16,
    alignItems: 'center',
    justifyContent: 'space-between',
    overflow: 'hidden',
    position: 'relative',
    shadowColor: '#000',
    shadowOpacity: 0.14,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 4,
  },
  cardGlowTop: {
    position: 'absolute',
    width: 210,
    height: 150,
    borderRadius: 105,
    top: -72,
    left: -8,
  },
  cardTopMeta: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  cardTimeChip: {
    backgroundColor: 'rgba(0,0,0,0.22)',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  cardTimeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
  cardHeroEmoji: {
    fontSize: 48,
    marginTop: 2,
  },
  cardKicker: {
    color: 'rgba(255,255,255,0.82)',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
  },
  cardTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
    marginTop: -4,
  },
  cardPlayPill: {
    backgroundColor: '#FFFFFF',
    borderRadius: 999,
    paddingHorizontal: 34,
    paddingVertical: 8,
    marginTop: 2,
  },
  cardPlayText: {
    fontSize: 15,
    fontWeight: '800',
  },
  heroCenter: {
    alignItems: 'center',
    paddingHorizontal: 28,
    gap: 10,
  },
  heroEyebrow: {
    fontSize: 14,
    fontWeight: '600',
  },
  heroScoreRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  heroTrophy: {
    fontSize: 32,
  },
  heroScore: {
    fontSize: 36,
    fontWeight: '800',
    letterSpacing: -0.8,
    fontVariant: ['tabular-nums'],
  },
  heroProgressWrap: {
    width: '100%',
    maxWidth: 280,
    alignItems: 'center',
    gap: 6,
    marginTop: 2,
  },
  heroProgressTrack: {
    width: '100%',
    height: 7,
    borderRadius: 999,
    overflow: 'hidden',
  },
  heroProgressFill: {
    height: '100%',
    borderRadius: 999,
  },
  heroProgressCaption: {
    fontSize: 12,
    fontWeight: '600',
  },
  microPillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginTop: 6,
  },
  microPill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  microPillText: {
    fontSize: 12,
    fontWeight: '600',
  },
  actionDock: {
    paddingHorizontal: 28,
    gap: 14,
    maxWidth: 440,
    width: '100%',
    alignSelf: 'center',
  },
  continueBtn: {
    borderRadius: 999,
    paddingVertical: 15,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    shadowColor: '#2563EB',
    shadowOpacity: 0.28,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 4,
  },
  continueTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
  },
  continueSub: {
    color: 'rgba(255,255,255,0.9)',
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  newGameWrap: {
    position: 'relative',
  },
  newGameBtn: {
    borderRadius: 999,
    borderWidth: 1,
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  newGameText: {
    fontSize: 18,
    fontWeight: '700',
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(10,16,28,0.45)',
    justifyContent: 'flex-end',
  },
  sheetCard: {
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 28,
  },
  sheetHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 14,
  },
  sheetTitle: {
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
    marginBottom: 12,
  },
  sheetList: {
    borderRadius: 18,
    overflow: 'hidden',
  },
  sheetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    paddingHorizontal: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  sheetRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  sheetEmoji: {
    fontSize: 22,
  },
  sheetRowTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  sheetRowSub: {
    fontSize: 12,
    marginTop: 1,
  },
  sheetXp: {
    fontSize: 13,
    fontWeight: '800',
  },
  sheetHelpLink: {
    alignSelf: 'center',
    marginTop: 14,
    paddingVertical: 6,
    paddingHorizontal: 16,
  },
  sheetHelpText: {
    fontSize: 14,
    fontWeight: '600',
  },
});
