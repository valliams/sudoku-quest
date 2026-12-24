import React from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, useColorScheme, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useGameStore } from '../src/state/gameStore';
import { resolveTheme } from '../src/shared/theme';

const RULES = [
  { emoji: '🔢', title: 'Fill every row, column, and 3×3 box', body: 'Place digits 1 through 9 so each appears exactly once in every row, column, and highlighted box.' },
  { emoji: '❤️', title: 'Strict three-life rule', body: 'Every game gives you 3 lives. A third incorrect committed digit ends the run immediately. Notes and erasing never cost lives, and undo cannot restore lost lives.' },
  { emoji: '💡', title: 'One free hint per day', body: 'Enjoy one daily free hint (UTC day). Extra hints can be unlocked with a rewarded video verified securely by our backend—no banner or interstitial ads.' },
  { emoji: '✨', title: 'Offline-first, guest by default', body: 'No sign-up wall. Play anywhere offline. Sign in optionally with Google or Apple to back up your history, statistics, and achievements.' },
];

export default function OnboardingScreen() {
  const router = useRouter();
  const systemScheme = useColorScheme();
  const { settings, completeOnboarding } = useGameStore();
  const theme = resolveTheme(settings.theme, systemScheme);

  const handleDone = async () => {
    await completeOnboarding();
    router.back();
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.background }]}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.hero}>
          <Image
            source={require('../assets/logo.png')}
            style={styles.logo}
            resizeMode="contain"
            accessibilityLabel="Sudoku Quest logo"
          />
          <Text style={[styles.title, { color: theme.text }]}>Welcome to Sudoku Quest</Text>
          <Text style={[styles.lead, { color: theme.textSecondary }]}>
            Sharp, calm Sudoku built for offline focus.
          </Text>
        </View>

        <View style={styles.list}>
          {RULES.map((item) => (
            <View
              key={item.title}
              style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
            >
              <Text style={styles.cardEmoji}>{item.emoji}</Text>
              <View style={styles.cardText}>
                <Text style={[styles.cardTitle, { color: theme.text }]}>{item.title}</Text>
                <Text style={[styles.cardBody, { color: theme.textSecondary }]}>{item.body}</Text>
              </View>
            </View>
          ))}
        </View>

        <Pressable
          onPress={handleDone}
          style={({ pressed }) => [
            styles.button,
            { backgroundColor: theme.accent, opacity: pressed ? 0.9 : 1 },
          ]}
        >
          <Text style={[styles.buttonText, { color: theme.accentText }]}>Start Playing</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { padding: 24, gap: 18, maxWidth: 500, width: '100%', alignSelf: 'center' },
  hero: { alignItems: 'center', gap: 8, paddingTop: 8 },
  logo: { width: 96, height: 96, borderRadius: 22, marginBottom: 4 },
  title: { fontSize: 26, fontWeight: '800', textAlign: 'center', letterSpacing: -0.4 },
  lead: { fontSize: 15, textAlign: 'center' },
  list: { gap: 12 },
  card: {
    borderWidth: 1,
    borderRadius: 18,
    padding: 15,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  cardEmoji: { fontSize: 22, marginTop: 1 },
  cardText: { flex: 1, gap: 4 },
  cardTitle: { fontSize: 15, fontWeight: '700' },
  cardBody: { fontSize: 13, lineHeight: 19 },
  button: { borderRadius: 999, paddingVertical: 16, alignItems: 'center', marginTop: 4 },
  buttonText: { fontSize: 16, fontWeight: '800' },
});
