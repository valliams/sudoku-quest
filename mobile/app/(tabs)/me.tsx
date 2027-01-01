import React from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Constants from 'expo-constants';
import { useRouter } from 'expo-router';
import { useShallow } from 'zustand/react/shallow';
import { ACHIEVEMENT_CATALOG } from '../../src/domain/progression/achievements';
import { computeLevelProgress } from '../../src/domain/progression/xp';
import { useGameStore } from '../../src/state/gameStore';
import type { ThemePalette } from '../../src/shared/theme';
import { showDialog } from '../../src/shared/dialog';
import { useAppTheme } from '../../src/shared/useAppTheme';
import { SIGN_IN_ENABLED } from '../../src/shared/config';
import { formatTimeUntil } from '../../src/shared/utils';

const APP_VERSION = Constants.expoConfig?.version ?? '';

export default function MeScreen() {
  const router = useRouter();
  const theme = useAppTheme();
  const { player, statistics, unlockedAchievementIds, hintGate, pendingSyncCount, syncStatus } = useGameStore(
    useShallow((s) => ({
      player: s.player,
      statistics: s.statistics,
      unlockedAchievementIds: s.unlockedAchievementIds,
      hintGate: s.hintGate,
      pendingSyncCount: s.pendingSyncCount,
      syncStatus: s.syncStatus,
    })),
  );
  const isDark = theme.mode === 'dark';
  const levelInfo = computeLevelProgress(statistics.totalXp);
  const isLinked = player?.accountStatus === 'linked';
  const isBackedUp = isLinked && pendingSyncCount === 0 && syncStatus !== 'signed_out';
  const accountMeta = !isLinked
    ? 'Sign in'
    : syncStatus === 'signed_out'
      ? 'Sign in again'
      : syncStatus === 'syncing'
        ? 'Syncing…'
        : pendingSyncCount > 0
          ? 'Waiting to sync'
          : 'Up to date';

  const handleAbout = () => {
    showDialog(
      'About Sudoku Quest',
      `Version ${APP_VERSION}\n\nSudoku crafted for calm, focused play. Playable offline, with three lives per game and one free hint every day.`,
    );
  };

  const handlePrivacy = () => {
    showDialog(
      'Privacy & Data',
      isLinked
        ? 'Your games and statistics are stored on this device. Finished games, XP and hint usage are also backed up to your account. If you join the leaderboard, other players see your nickname and trophies, and your district only if you share it. You can delete your account in Settings.'
        : 'Your games, notes and statistics are stored only on this device. No account is needed.',
    );
  };

  const handleHintsInfo = () => {
    const statusText =
      hintGate.status === 'free_available'
        ? 'Your free hint is ready to use!'
        : hintGate.availableCredits > 0
          ? `You have ${hintGate.availableCredits} extra ${hintGate.availableCredits === 1 ? 'hint' : 'hints'} available.`
          : `You have used today's free hint.${
              hintGate.nextResetAt ? ` The next one arrives in ${formatTimeUntil(hintGate.nextResetAt)}.` : ''
            }`;
    showDialog('Daily Free Hint', `${statusText}\n\nA hint is only used up when you place it on the board.`);
  };

  return (
      <ScrollView
        style={{ backgroundColor: theme.background }}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        {/* Top Standalone Hero Cards */}
        <HeroShortcutCard
          icon="🏅"
          iconBg={isDark ? '#243518' : '#EDF7DC'}
          title="Achievements"
          subtitle={`${unlockedAchievementIds.length} of ${ACHIEVEMENT_CATALOG.length} unlocked`}
          theme={theme}
          onPress={() => router.navigate('/achievements')}
        />

        <HeroShortcutCard
          icon="🏆"
          iconBg={isDark ? '#1A2D4E' : '#E3EEFD'}
          title={`Level ${levelInfo.level} · ${levelInfo.totalXp.toLocaleString()} XP`}
          subtitle={isBackedUp ? 'Backed up to your account' : 'Saved on this device'}
          theme={theme}
          onPress={() => router.navigate('/statistics')}
        />

        <HeroShortcutCard
          icon="📊"
          iconBg={isDark ? '#172E4B' : '#E1EEFF'}
          title="Statistics"
          subtitle={`${statistics.gamesCompleted} solved · ${Math.round(statistics.winRate * 100)}% win rate`}
          theme={theme}
          onPress={() => router.navigate('/statistics')}
        />

        {/* Grouped Game & Preferences Card */}
        <View
          style={[
            styles.groupCard,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          <GroupRow
            icon="⚙️"
            iconBg="#EF4444"
            title="Settings"
            theme={theme}
            onPress={() => router.push('/settings')}
          />
          <GroupRow
            icon="🎓"
            iconBg="#F59E0B"
            title="How to Play"
            theme={theme}
            onPress={() => router.push('/onboarding')}
          />
          <GroupRow
            icon="💡"
            iconBg="#06B6D4"
            title="Daily Free Hint"
            meta={hintGate.status === 'free_available' ? 'Ready' : `${hintGate.availableCredits}`}
            theme={theme}
            isLast
            onPress={handleHintsInfo}
          />
        </View>

        {/* Grouped Help & Privacy Card */}
        <View
          style={[
            styles.groupCard,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          {isLinked || SIGN_IN_ENABLED ? (
            <GroupRow
              icon="☁️"
              iconBg="#2563EB"
              title="Account & Sync"
              meta={accountMeta}
              theme={theme}
              onPress={() => router.push('/settings')}
            />
          ) : null}
          <GroupRow
            icon="ℹ️"
            iconBg="#3B82F6"
            title="About Sudoku Quest"
            theme={theme}
            onPress={handleAbout}
          />
          <GroupRow
            icon="🛡️"
            iconBg="#6366F1"
            title="Privacy & Data"
            theme={theme}
            isLast
            onPress={handlePrivacy}
          />
        </View>

        {/* Brand Footer */}
        <View style={styles.brandFooter}>
          <Image
            source={require('../../assets/logo.png')}
            style={styles.footerLogo}
            resizeMode="contain"
            accessibilityLabel="Sudoku Quest logo"
          />
          <Text style={[styles.footerName, { color: theme.textSecondary }]}>Sudoku Quest</Text>
          <Text style={[styles.footerVersion, { color: theme.textMuted }]}>Version {APP_VERSION}</Text>
        </View>
      </ScrollView>
  );
}

function HeroShortcutCard({
  icon,
  iconBg,
  title,
  subtitle,
  theme,
  onPress,
}: {
  icon: string;
  iconBg: string;
  title: string;
  subtitle: string;
  theme: ThemePalette;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.heroCard,
        {
          backgroundColor: theme.surface,
          borderColor: theme.border,
          opacity: pressed ? 0.88 : 1,
          transform: [{ scale: pressed ? 0.99 : 1 }],
        },
      ]}
    >
      <View style={[styles.heroIconCircle, { backgroundColor: iconBg }]}>
        <Text style={styles.heroIconEmoji}>{icon}</Text>
      </View>
      <View style={styles.heroTextWrap}>
        <Text style={[styles.heroTitle, { color: theme.text }]}>{title}</Text>
        <Text style={[styles.heroSub, { color: theme.textSecondary }]}>{subtitle}</Text>
      </View>
      <Text style={[styles.chevron, { color: theme.textMuted }]}>›</Text>
    </Pressable>
  );
}

function GroupRow({
  icon,
  iconBg,
  title,
  meta,
  theme,
  isLast,
  onPress,
}: {
  icon: string;
  iconBg: string;
  title: string;
  meta?: string;
  theme: ThemePalette;
  isLast?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.groupRow,
        !isLast && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border },
        { backgroundColor: pressed ? theme.background : 'transparent' },
      ]}
    >
      <View style={[styles.squareIcon, { backgroundColor: iconBg }]}>
        <Text style={styles.squareIconEmoji}>{icon}</Text>
      </View>
      <Text style={[styles.rowTitle, { color: theme.text }]}>{title}</Text>
      {meta ? (
        <Text style={[styles.rowMeta, { color: theme.textMuted }]}>{meta}</Text>
      ) : null}
      <Text style={[styles.chevron, { color: theme.textMuted }]}>›</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: 16,
    paddingTop: 18,
    paddingBottom: 28,
    gap: 14,
    maxWidth: 540,
    width: '100%',
    alignSelf: 'center',
  },
  heroCard: {
    borderRadius: 18,
    borderWidth: 1,
    paddingVertical: 16,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  heroIconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroIconEmoji: {
    fontSize: 28,
  },
  heroTextWrap: {
    flex: 1,
    gap: 2,
  },
  heroTitle: {
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  heroSub: {
    fontSize: 13,
    fontWeight: '500',
  },
  groupCard: {
    borderRadius: 18,
    borderWidth: 1,
    overflow: 'hidden',
    marginTop: 4,
    shadowColor: '#000',
    shadowOpacity: 0.03,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  groupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 13,
    paddingHorizontal: 15,
    gap: 14,
  },
  squareIcon: {
    width: 34,
    height: 34,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  squareIconEmoji: {
    fontSize: 18,
  },
  rowTitle: {
    flex: 1,
    fontSize: 16,
    fontWeight: '500',
  },
  rowMeta: {
    fontSize: 13,
    fontWeight: '500',
    marginRight: 2,
  },
  chevron: {
    fontSize: 24,
    fontWeight: '300',
    marginTop: -2,
  },
  brandFooter: {
    alignItems: 'center',
    paddingTop: 12,
    paddingBottom: 6,
    gap: 4,
  },
  footerLogo: {
    width: 44,
    height: 44,
    borderRadius: 10,
    marginBottom: 2,
  },
  footerName: {
    fontSize: 13,
    fontWeight: '700',
  },
  footerVersion: {
    fontSize: 11,
    fontWeight: '500',
  },
});
