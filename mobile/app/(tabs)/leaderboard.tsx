import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useShallow } from 'zustand/react/shallow';
import { Board } from '../../src/features/leaderboard/Board';
import { Coupons } from '../../src/features/leaderboard/Coupons';
import { ActionRow, Section } from '../../src/features/settings/SettingsRows';
import { ApiError, type Coupon, type RevealedVoucher } from '../../src/services/api/apiClient';
import { getApproximatePosition } from '../../src/services/location/position';
import { showDialog } from '../../src/shared/dialog';
import type { ThemePalette } from '../../src/shared/theme';
import { useAppTheme } from '../../src/shared/useAppTheme';
import { formatTimeUntil } from '../../src/shared/utils';
import { useGameStore } from '../../src/state/gameStore';
import { useLeaderboardStore } from '../../src/state/leaderboardStore';

type Tab = 'weekly' | 'monthly';

const HINT_PRIZES: Record<Tab, string> = { weekly: '3, 2, or 1 extra hints', monthly: '10, 6, or 3 extra hints' };

function describePrizes(tab: Tab, vouchers: boolean): string {
  const coupon = tab === 'weekly' ? 'a coupon' : 'a premium coupon';
  return vouchers
    ? `The top 3 win ${coupon} for a gift voucher while supplies last, otherwise for ${HINT_PRIZES[tab]}.`
    : `The top 3 win ${coupon} for ${HINT_PRIZES[tab]}.`;
}

const RULES = [
  'Taking part is free. No purchase helps you win.',
  'Easy puzzles earn 10 trophies, Medium 20, Hard 35, Expert 55, and Master 80. You get 5 more for no mistakes, 5 for no hints, and 10 for the daily challenge. Each puzzle counts once.',
  'Weeks start on Monday and months on the 1st, at 00:00 UTC. Results are final about 6 hours after the end. On equal trophies, whoever reached them first is ahead.',
  'The top 3 of each board win. Gift vouchers need at least 10 players with trophies on the board. They go to the winners with the most trophies until none are left; the other winners get extra hints.',
  'We check results before releasing a voucher. Cheating, or using a false location, forfeits the prize.',
  'Google and Apple do not sponsor this contest and are not involved in it.',
].join('\n\n');

export default function LeaderboardScreen() {
  const theme = useAppTheme();
  const router = useRouter();
  const accountId = useGameStore((s) => s.player?.cloudPlayerId ?? null);
  const sessionEnded = useGameStore((s) => s.syncStatus === 'signed_out');
  const store = useLeaderboardStore(
    useShallow((s) => ({
      overview: s.accountId === accountId ? s.overview : null,
      failed: s.failed,
      load: s.load,
      run: s.run,
      redeem: s.redeem,
      revealVoucher: s.revealVoucher,
    })),
  );
  const { overview, load } = store;
  const [tab, setTab] = useState<Tab>('weekly');
  const [busy, setBusy] = useState(false);
  const [codes, setCodes] = useState<Record<string, RevealedVoucher>>({});

  useFocusEffect(
    useCallback(() => {
      void load();
      // Runs again when the player signs in or out.
    }, [load, accountId]),
  );

  const attempt = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } catch {
      showDialog('Something went wrong', 'Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleShareDistrict = () =>
    attempt(async () => {
      const position = await getApproximatePosition();
      if (position.status === 'denied') {
        showDialog('Location is off', 'To join the district leaderboard, allow location access for Sudoku Quest in your settings. Everything else works without it.');
        return;
      }
      if (position.status === 'unavailable') {
        showDialog('Location not found', 'Your location could not be determined. Check that location is turned on, then try again.');
        return;
      }
      const { latitude, longitude } = position;
      try {
        await store.run((api) => api.shareDistrict({ latitude, longitude }));
      } catch (err) {
        const code = err instanceof ApiError ? err.code : '';
        if (code === 'REGION_NOT_SUPPORTED') {
          showDialog('Not available here yet', 'There is no district leaderboard for your area yet.');
        } else if (code === 'REGION_LOCKED') {
          showDialog('Back next month', 'You left a district leaderboard this month. You can join one again next month.');
        } else throw err;
      }
    });

  const handleShowCode = (coupon: Coupon) =>
    attempt(async () => {
      const code = await store.revealVoucher(coupon.id);
      setCodes((shown) => ({ ...shown, [coupon.id]: code }));
    });

  const handleRedeem = (coupon: Coupon) =>
    attempt(async () => {
      await store.redeem(coupon.id);
      showDialog('Hints added', `You have ${coupon.hints} more extra ${coupon.hints === 1 ? 'hint' : 'hints'}. They are used after your free daily hint.`);
    });

  const handleStopSharing = () =>
    showDialog(
      'Stop sharing your district?',
      'You leave the district leaderboard, and your district is deleted from the server. You can join again next month.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Stop Sharing', style: 'destructive', onPress: () => void attempt(() => store.run((api) => api.stopSharingDistrict())) },
      ],
    );

  const handleLeave = () =>
    showDialog('Leave the leaderboard?', 'Other players no longer see you, and you cannot win coupons. Your progress and the coupons you have are kept.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: () => void attempt(() => store.run((api) => api.leaveLeaderboard())) },
    ]);

  if (!accountId || sessionEnded) {
    return (
      <Intro
        theme={theme}
        body={
          accountId
            ? 'Your session has ended. Sign in again to see the leaderboard.'
            : 'Compete with up to 99 other players each week. You need an account so that your trophies can be counted.'
        }
        action="Sign In"
        onPress={() => router.push('/settings')}
      />
    );
  }

  if (!overview) {
    return store.failed ? (
      <Intro
        theme={theme}
        body="The leaderboard could not be loaded. Check your connection."
        action="Try Again"
        onPress={() => void load()}
      />
    ) : (
      <View style={[styles.center, { backgroundColor: theme.background }]}>
        <ActivityIndicator color={theme.accent} />
      </View>
    );
  }

  const coupons = (redeemed: boolean) => (
    <Coupons
      title={redeemed ? 'Used coupons' : 'Your coupons'}
      coupons={overview.coupons.filter((c) => c.redeemed === redeemed)}
      busy={busy}
      theme={theme}
      codes={codes}
      onRedeem={(c) => void handleRedeem(c)}
      onShowCode={(c) => void handleShowCode(c)}
    />
  );

  if (!overview.joined) {
    return (
      <Intro
        theme={theme}
        body="Each week you are placed in a random group of up to 100 players. Solve puzzles to collect trophies; harder ones are worth more. Others see only a made-up nickname and your trophies, never your name."
        action="Join the Leaderboard"
        busy={busy}
        onPress={() => void attempt(() => store.run((api) => api.joinLeaderboard()))}
      >
        {coupons(false)}
      </Intro>
    );
  }

  const board = tab === 'weekly' ? overview.weekly : overview.monthly;

  return (
    <ScrollView style={{ backgroundColor: theme.background }} contentContainerStyle={styles.content}>
      <View accessibilityRole="tablist" style={[styles.tabs, { backgroundColor: theme.surfaceElevated }]}>
        {(['weekly', 'monthly'] as const).map((value) => (
          <Pressable
            key={value}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === value }}
            onPress={() => setTab(value)}
            style={[styles.tab, tab === value && { backgroundColor: theme.surface }]}
          >
            <Text style={[styles.tabText, { color: tab === value ? theme.text : theme.textSecondary }]}>
              {value === 'weekly' ? 'This Week' : (overview.region?.name.split(',')[0] ?? 'My District')}
            </Text>
          </Pressable>
        ))}
      </View>

      {coupons(false)}

      {store.failed ? (
        <Text style={[styles.note, { color: theme.warning }]}>Could not refresh. These are the last known results.</Text>
      ) : null}

      {board ? (
        <>
          <View style={styles.info}>
            <Text style={[styles.heading, { color: theme.text }]}>
              {tab === 'weekly' ? 'Your weekly group' : `${overview.region?.name} this month`}
            </Text>
            <Text style={[styles.note, { color: theme.textSecondary }]}>
              {board.playerCount.toLocaleString()} {board.playerCount === 1 ? 'player' : 'players'} · Ends in{' '}
              {formatLongTimeUntil(board.endsAt)}
            </Text>
            <Text style={[styles.note, { color: theme.textSecondary }]}>{describePrizes(tab, overview.voucherPrizes[tab])}</Text>
          </View>
          <Board board={board} theme={theme} />
        </>
      ) : (
        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.heading, { color: theme.text }]}>Compete in your district</Text>
          <Text style={[styles.body, { color: theme.textSecondary }]}>
            {describePrizes('monthly', overview.voucherPrizes.monthly)} This is optional. Your approximate location
            (to about 1 km) is sent once to find your district. We keep only the district, and you can remove it at any
            time.
          </Text>
          <PrimaryButton label="Share My District" busy={busy} theme={theme} onPress={() => void handleShareDistrict()} />
        </View>
      )}

      {coupons(true)}

      <Section
        title="Leaderboard options"
        theme={theme}
      >
        <ActionRow first label="Rules and prizes" theme={theme} onPress={() => showDialog('Rules and prizes', RULES)} />
        <ActionRow
          label="Get a new nickname"
          theme={theme}
          disabled={busy}
          onPress={() => void attempt(() => store.run((api) => api.changeNickname()))}
        />
        {overview.region ? (
          <ActionRow label="Stop sharing my district" theme={theme} disabled={busy} onPress={handleStopSharing} />
        ) : null}
        <ActionRow label="Leave the leaderboard" color={theme.danger} theme={theme} disabled={busy} onPress={handleLeave} />
      </Section>
    </ScrollView>
  );
}

function formatLongTimeUntil(iso: string): string {
  const days = Math.floor((Date.parse(iso) - Date.now()) / 86_400_000);
  if (days < 1) return formatTimeUntil(iso);
  return days === 1 ? '1 day' : `${days} days`;
}

function PrimaryButton({
  label,
  busy,
  theme,
  onPress,
}: {
  label: string;
  busy?: boolean;
  theme: ThemePalette;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [styles.button, { backgroundColor: theme.accent, opacity: busy || pressed ? 0.7 : 1 }]}
    >
      {busy ? (
        <ActivityIndicator color={theme.accentText} />
      ) : (
        <Text style={[styles.buttonText, { color: theme.accentText }]}>{label}</Text>
      )}
    </Pressable>
  );
}

function Intro({
  body,
  action,
  busy,
  theme,
  onPress,
  children,
}: {
  body: string;
  action: string;
  busy?: boolean;
  theme: ThemePalette;
  onPress: () => void;
  children?: React.ReactNode;
}) {
  return (
    <ScrollView style={{ backgroundColor: theme.background }} contentContainerStyle={styles.content}>
      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={styles.hero}>🏆</Text>
        <Text style={[styles.body, { color: theme.textSecondary }]}>{body}</Text>
        <PrimaryButton label={action} busy={busy} theme={theme} onPress={onPress} />
      </View>
      {children}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  content: { padding: 16, paddingBottom: 28, gap: 18, maxWidth: 540, width: '100%', alignSelf: 'center' },
  tabs: { flexDirection: 'row', borderRadius: 14, padding: 4, gap: 4 },
  tab: { flex: 1, minHeight: 44, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  tabText: { fontSize: 15, fontWeight: '600' },
  info: { gap: 4, paddingHorizontal: 4 },
  heading: { fontSize: 18, fontWeight: '700' },
  note: { fontSize: 13, lineHeight: 19 },
  card: { borderRadius: 18, borderWidth: 1, padding: 18, gap: 14 },
  hero: { fontSize: 44, textAlign: 'center' },
  body: { fontSize: 15, lineHeight: 22 },
  button: { minHeight: 48, borderRadius: 999, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  buttonText: { fontSize: 16, fontWeight: '700' },
});
