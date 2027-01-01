import React from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useGameStore } from '../src/state/gameStore';
import { useAppTheme } from '../src/shared/useAppTheme';

const RULES = [
  {
    emoji: '🔢',
    title: 'Fill every row, column, and 3×3 box',
    body: 'Place the digits 1 to 9 so that each appears exactly once in every row, column, and box.',
  },
  {
    emoji: '❤️',
    title: 'You have three lives',
    body: 'The third wrong digit ends the game. Notes and erasing never cost a life, and undo does not bring one back.',
  },
  {
    emoji: '✏️',
    title: 'Use notes to think ahead',
    body: 'Turn on Notes to pencil in possible digits. They are tidied up as you place the right ones.',
  },
  {
    emoji: '💡',
    title: 'One free hint every day',
    body: 'Stuck? A hint places one digit and explains the logic behind it.',
  },
  {
    emoji: '🔓',
    title: 'Level up to unlock harder puzzles',
    body: 'You start with Easy. Solving puzzles earns XP, and new levels open Medium, Hard, Expert, and Master.',
  },
  {
    emoji: '✈️',
    title: 'Play anywhere',
    body: 'No account and no connection needed. Your progress is saved on this device as you play.',
  },
];

export default function OnboardingScreen() {
  const router = useRouter();
  const theme = useAppTheme();
  const firstRun = useGameStore((s) => !s.settings.onboardingCompleted);
  const completeOnboarding = useGameStore((s) => s.completeOnboarding);

  const handleDone = () => {
    if (firstRun) void completeOnboarding();
    if (router.canGoBack()) router.back();
    else router.replace('/');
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
          <Text style={[styles.title, { color: theme.text }]}>
            {firstRun ? 'Welcome to Sudoku Quest' : 'How to Play'}
          </Text>
          <Text style={[styles.lead, { color: theme.textSecondary }]}>
            Calm, focused Sudoku.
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
          accessibilityRole="button"
          onPress={handleDone}
          style={({ pressed }) => [
            styles.button,
            { backgroundColor: theme.accent, opacity: pressed ? 0.9 : 1 },
          ]}
        >
          <Text style={[styles.buttonText, { color: theme.accentText }]}>
            {firstRun ? 'Start Playing' : 'Got It'}
          </Text>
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
