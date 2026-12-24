import React from 'react';
import {
  Alert,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useColorScheme,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { ACHIEVEMENT_CATALOG } from '../src/domain/progression/achievements';
import { computeLevelProgress } from '../src/domain/progression/xp';
import { useGameStore } from '../src/state/gameStore';
import { resolveTheme } from '../src/shared/theme';

export default function MeScreen() {
  const router = useRouter();
  const systemScheme = useColorScheme();
  const {
    player,
    settings,
    statistics,
    unlockedAchievementIds,
    hintGate,
    pendingSyncCount,
    resetLocalData,
  } = useGameStore();
  const theme = resolveTheme(settings.theme, systemScheme);
  const isDark = theme.mode === 'dark';
  const levelInfo = computeLevelProgress(statistics.totalXp);
  const isLinked = player?.accountStatus === 'linked';

  const handleAbout = () => {
    Alert.alert(
      'About Sudoku Quest',
      'Sudoku Quest v1.0.0\n\nOffline-first Sudoku crafted for calm, focused play. One free hint every UTC day, strict 3-life rules, and optional cloud sync.',
    );
  };

  const handlePrivacy = () => {
    Alert.alert(
      'Privacy & Data',
      'You play as a guest by default—your games, notes, and statistics stay privately on this device in SQLite. No banner or interstitial ads are ever shown. Cloud backup is strictly optional.',
    );
  };

  const handleHintsInfo = () => {
    const statusText =
      hintGate.status === 'free_available'
        ? 'Your 1 daily free hint is ready to use!'
        : hintGate.availableCredits > 0
          ? `You have ${hintGate.availableCredits} verified reward hint credit(s) available.`
          : 'Your daily free hint has been used today. It resets at 00:00 UTC.';
    Alert.alert('Daily Free Hint', `${statusText}\n\nHints are only consumed when you apply them to the board.`);
  };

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

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.surface }]}>
      {/* Clean Centered Top Header */}
      <View style={[styles.header, { backgroundColor: theme.surface, borderBottomColor: theme.border }]}>
        <Text style={[styles.headerTitle, { color: theme.text }]}>Me</Text>
      </View>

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
          onPress={() => router.push('/achievements')}
        />

        <HeroShortcutCard
          icon="🏆"
          iconBg={isDark ? '#1A2D4E' : '#E3EEFD'}
          title={`Level ${levelInfo.level} · ${levelInfo.totalXp.toLocaleString()} XP`}
          subtitle={isLinked ? 'Cloud-synced account' : 'Guest mode · Offline ready'}
          theme={theme}
          onPress={() => router.push('/settings')}
        />

        <HeroShortcutCard
          icon="📊"
          iconBg={isDark ? '#172E4B' : '#E1EEFF'}
          title="Statistics"
          subtitle={`${statistics.gamesCompleted} solved · ${Math.round(statistics.winRate * 100)}% win rate`}
          theme={theme}
          onPress={() => router.push('/statistics')}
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
          <GroupRow
            icon="☁️"
            iconBg="#2563EB"
            title="Account & Sync"
            meta={isLinked ? `${pendingSyncCount} pending` : 'Guest'}
            theme={theme}
            onPress={() => router.push('/settings')}
          />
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
            onPress={handlePrivacy}
          />
          <GroupRow
            icon="🗑️"
            iconBg="#E11D48"
            title="Reset Local Data"
            titleColor={theme.danger}
            theme={theme}
            isLast
            onPress={handleReset}
          />
        </View>

        {/* Brand Footer */}
        <View style={styles.brandFooter}>
          <Image
            source={require('../assets/logo.png')}
            style={styles.footerLogo}
            resizeMode="contain"
            accessibilityLabel="Sudoku Quest logo"
          />
          <Text style={[styles.footerName, { color: theme.textSecondary }]}>Sudoku Quest</Text>
          <Text style={[styles.footerVersion, { color: theme.textMuted }]}>Version 1.0.0</Text>
        </View>
      </ScrollView>

      {/* Anchored Bottom Navigation Bar */}
      <View
        style={[
          styles.tabBar,
          { backgroundColor: theme.surface, borderTopColor: theme.border },
        ]}
      >
        <TabItem
          icon="🏠"
          label="Main"
          color={theme.textMuted}
          onPress={() => router.replace('/')}
        />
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
          active
          color={theme.accent}
          onPress={() => {}}
        />
      </View>
    </SafeAreaView>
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
  theme: ReturnType<typeof resolveTheme>;
  onPress: () => void;
}) {
  return (
    <Pressable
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
  titleColor,
  meta,
  theme,
  isLast,
  onPress,
}: {
  icon: string;
  iconBg: string;
  title: string;
  titleColor?: string;
  meta?: string;
  theme: ReturnType<typeof resolveTheme>;
  isLast?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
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
      <Text style={[styles.rowTitle, { color: titleColor ?? theme.text }]}>{title}</Text>
      {meta ? (
        <Text style={[styles.rowMeta, { color: theme.textMuted }]}>{meta}</Text>
      ) : null}
      <Text style={[styles.chevron, { color: theme.textMuted }]}>›</Text>
    </Pressable>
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
  header: {
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerTitle: {
    fontSize: 19,
    fontWeight: '700',
  },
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
});
