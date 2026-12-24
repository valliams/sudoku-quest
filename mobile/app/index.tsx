import React, { useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useColorScheme,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { DIFFICULTIES, type Difficulty } from '../src/domain/sudoku/types';
import {
  BASE_XP_BY_DIFFICULTY,
  computeLevelProgress,
  DAILY_CHALLENGE_BONUS_XP,
} from '../src/domain/progression/xp';
import { ACHIEVEMENT_CATALOG } from '../src/domain/progression/achievements';
import { useGameStore } from '../src/state/gameStore';
import { resolveTheme } from '../src/shared/theme';
import { formatDuration } from '../src/shared/utils';

const DIFFICULTY_META: Record<
  Difficulty,
  { emoji: string; label: string; color: string; desc: string }
> = {
  easy: { emoji: '🌱', label: 'Easy', color: '#16A34A', desc: 'Relaxed warm-up' },
  medium: { emoji: '⚡', label: 'Medium', color: '#2563EB', desc: 'Balanced classic' },
  hard: { emoji: '🔥', label: 'Hard', color: '#EA580C', desc: 'Sharp deduction' },
  expert: { emoji: '💎', label: 'Expert', color: '#7C3AED', desc: 'Deep logic test' },
  master: { emoji: '👑', label: 'Master', color: '#E11D48', desc: 'Peak challenge' },
};

function formatTodayLabel(): string {
  try {
    return new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export default function HomeScreen() {
  const router = useRouter();
  const systemScheme = useColorScheme();
  const {
    initialized,
    loading,
    lastError,
    player,
    settings,
    activeGame,
    statistics,
    unlockedAchievementIds,
    hintGate,
    bootstrap,
    startNewGame,
    startDailyChallenge,
    resumeLatestGame,
  } = useGameStore();
  const theme = resolveTheme(settings.theme, systemScheme);
  const isDark = theme.mode === 'dark';
  const [pickerVisible, setPickerVisible] = useState(false);

  const levelInfo = computeLevelProgress(statistics.totalXp);
  const xpRemaining = Math.max(0, levelInfo.nextLevelXp - levelInfo.currentLevelXp);
  const progressPct = Math.round(levelInfo.progressRatio * 100);
  const canResume = activeGame && (activeGame.status === 'active' || activeGame.status === 'paused');

  const handleSelectDifficulty = async (difficulty: Difficulty) => {
    setPickerVisible(false);
    await startNewGame(difficulty);
    router.push('/game');
  };

  const handleContinue = async () => {
    const ok = await resumeLatestGame();
    if (ok) router.push('/game');
  };

  const handleDaily = async () => {
    setPickerVisible(false);
    await startDailyChallenge();
    router.push('/game');
  };

  const handleRestartCurrent = async () => {
    if (!activeGame) return;
    setPickerVisible(false);
    if (activeGame.isDailyChallenge) {
      await startDailyChallenge();
    } else {
      await startNewGame(activeGame.difficulty);
    }
    router.push('/game');
  };

  if (!initialized) {
    if (!loading && lastError) {
      return (
        <SafeAreaView style={[styles.center, { backgroundColor: theme.background, padding: 28, gap: 14 }]}>
          <Text style={styles.errorEmoji}>⚠️</Text>
          <Text style={[styles.errorTitle, { color: theme.danger }]}>Unable to start Sudoku Quest</Text>
          <Text style={[styles.errorSub, { color: theme.textSecondary }]}>{lastError}</Text>
          <Pressable
            onPress={() => void bootstrap()}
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
          source={require('../assets/logo.png')}
          style={styles.loadingLogo}
          resizeMode="contain"
          accessibilityLabel="Sudoku Quest logo"
        />
        <ActivityIndicator size="large" color={theme.accent} />
      </SafeAreaView>
    );
  }

  const todayLabel = formatTodayLabel();

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.background }]}>
      {/* Top Header */}
      <View style={styles.header}>
        <View style={styles.brandRow}>
          <Image
            source={require('../assets/logo.png')}
            style={styles.headerLogo}
            resizeMode="contain"
            accessibilityLabel="Sudoku Quest logo"
          />
          <Text style={[styles.brand, { color: theme.text }]}>Sudoku Quest</Text>
        </View>
        <Pressable
          onPress={() => router.push('/statistics')}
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
      <View style={styles.body}>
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
              <Text style={styles.cardHeroEmoji}>📅</Text>
              <Text style={styles.cardKicker}>DAILY CHALLENGE</Text>
              <Text style={styles.cardTitle}>{todayLabel}</Text>
              <View style={styles.cardPlayPill}>
                <Text style={[styles.cardPlayText, { color: '#2563EB' }]}>Play</Text>
              </View>
            </Pressable>

            {/* Card 2: Quick Quest */}
            <Pressable
              onPress={() => void handleSelectDifficulty('medium')}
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
                  <Text style={styles.cardTimeText}>+{BASE_XP_BY_DIFFICULTY.medium} XP</Text>
                </View>
              </View>
              <Text style={styles.cardHeroEmoji}>⚡</Text>
              <Text style={styles.cardKicker}>QUICK QUEST</Text>
              <Text style={styles.cardTitle}>Medium Run</Text>
              <View style={styles.cardPlayPill}>
                <Text style={[styles.cardPlayText, { color: '#C26D10' }]}>Play</Text>
              </View>
            </Pressable>

            {/* Card 3: Master Quest */}
            <Pressable
              onPress={() => void handleSelectDifficulty('master')}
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
                <Text style={[styles.cardPlayText, { color: '#6D28D9' }]}>Play</Text>
              </View>
            </Pressable>
          </ScrollView>
        </View>

        {/* Airy Centerpiece Hero Stats */}
        <View style={styles.heroCenter}>
          <Text style={[styles.heroEyebrow, { color: theme.textSecondary }]}>
            Level {levelInfo.level} · {player?.accountStatus === 'linked' ? 'Cloud Synced' : 'Offline Ready'}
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
                💡 {hintGate.status === 'free_available' ? '1 Free Hint' : `${hintGate.availableCredits} Credits`}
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
          {canResume ? (
            <Pressable
              onPress={handleContinue}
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
                ⏱ {formatDuration(activeGame.elapsedSeconds)} ·{' '}
                {activeGame.isDailyChallenge
                  ? 'Daily'
                  : DIFFICULTY_META[activeGame.difficulty].label}{' '}
                · {activeGame.livesRemaining} ❤️
              </Text>
            </Pressable>
          ) : null}

          <View style={styles.newGameWrap}>
            <Pressable
              onPress={() => setPickerVisible(true)}
              disabled={loading}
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
            <View style={[styles.streakBonusBubble, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <Text style={[styles.streakBonusText, { color: theme.warning }]}>🔥 +1</Text>
            </View>
          </View>
        </View>
      </View>

      {/* Anchored Bottom Navigation Bar */}
      <View
        style={[
          styles.tabBar,
          { backgroundColor: theme.surface, borderTopColor: theme.border },
        ]}
      >
        <TabItem icon="🏠" label="Main" active color={theme.accent} onPress={() => {}} />
        <TabItem
          icon="📊"
          label="Stats"
          color={theme.textMuted}
          onPress={() => router.push('/statistics')}
        />
        <TabItem
          icon="🏅"
          label="Badges"
          color={theme.textMuted}
          onPress={() => router.push('/achievements')}
        />
        <TabItem
          icon="👤"
          label="Me"
          color={theme.textMuted}
          onPress={() => router.replace('/me')}
        />
      </View>

      {/* Sleek Bottom-Sheet Difficulty Picker */}
      <Modal
        visible={pickerVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setPickerVisible(false)}
      >
        <Pressable style={styles.sheetBackdrop} onPress={() => setPickerVisible(false)}>
          <Pressable
            style={[
              styles.sheetCard,
              { backgroundColor: theme.surface },
            ]}
            onPress={() => {}}
          >
            <View style={[styles.sheetHandle, { backgroundColor: theme.border }]} />
            <Text style={[styles.sheetTitle, { color: theme.text }]}>Choose Difficulty</Text>

            <View style={styles.sheetList}>
              {DIFFICULTIES.map((d) => {
                const meta = DIFFICULTY_META[d];
                return (
                  <Pressable
                    key={d}
                    onPress={() => void handleSelectDifficulty(d)}
                    style={({ pressed }) => [
                      styles.sheetRow,
                      {
                        borderBottomColor: theme.border,
                        backgroundColor: pressed ? theme.background : 'transparent',
                      },
                    ]}
                  >
                    <View style={styles.sheetRowLeft}>
                      <Text style={styles.sheetEmoji}>{meta.emoji}</Text>
                      <View>
                        <Text style={[styles.sheetRowTitle, { color: theme.accent }]}>
                          {meta.label}
                        </Text>
                        <Text style={[styles.sheetRowSub, { color: theme.textMuted }]}>
                          {meta.desc}
                        </Text>
                      </View>
                    </View>
                    <Text style={[styles.sheetXp, { color: meta.color }]}>
                      +{BASE_XP_BY_DIFFICULTY[d]} XP
                    </Text>
                  </Pressable>
                );
              })}

              {canResume ? (
                <Pressable
                  onPress={() => void handleRestartCurrent()}
                  style={({ pressed }) => [
                    styles.sheetRow,
                    {
                      borderBottomWidth: 0,
                      backgroundColor: pressed ? theme.background : 'transparent',
                    },
                  ]}
                >
                  <View style={styles.sheetRowLeft}>
                    <Text style={styles.sheetEmoji}>🔄</Text>
                    <Text style={[styles.sheetRowTitle, { color: theme.danger }]}>Restart Current</Text>
                  </View>
                </Pressable>
              ) : null}
            </View>

            <Pressable
              onPress={() => {
                setPickerVisible(false);
                router.push('/onboarding');
              }}
              style={styles.sheetHelpLink}
            >
              <Text style={[styles.sheetHelpText, { color: theme.textSecondary }]}>
                How to play
              </Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

function TabItem({
  icon,
  label,
  active,
  color,
  onPress,
}: {
  icon: string;
  label: string;
  active?: boolean;
  color: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="tab"
      accessibilityState={{ selected: Boolean(active) }}
      style={({ pressed }) => [styles.tabItem, { opacity: pressed ? 0.65 : 1 }]}
    >
      <Text style={[styles.tabIcon, { opacity: active ? 1 : 0.6 }]}>{icon}</Text>
      <Text style={[styles.tabLabel, { color, fontWeight: active ? '700' : '500' }]}>{label}</Text>
    </Pressable>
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
    flex: 1,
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
  streakBonusBubble: {
    position: 'absolute',
    right: 12,
    top: -11,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 2,
    elevation: 3,
  },
  streakBonusText: {
    fontSize: 12,
    fontWeight: '800',
  },
  tabBar: {
    height: 62,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingBottom: 4,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  tabIcon: {
    fontSize: 20,
  },
  tabLabel: {
    fontSize: 11,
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
