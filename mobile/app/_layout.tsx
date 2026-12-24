import '../src/shared/installCrypto';
import React, { useEffect } from 'react';
import { Appearance, AppState, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Stack, type ErrorBoundaryProps } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useFonts } from 'expo-font';
import { useGameStore } from '../src/state/gameStore';
import { DialogHost } from '../src/shared/dialog';
import { useAppTheme } from '../src/shared/useAppTheme';

void SplashScreen.preventAutoHideAsync();

/** Last-resort screen: a render error must not leave the player with a blank app. */
export function ErrorBoundary({ retry }: ErrorBoundaryProps) {
  const theme = useAppTheme();
  useEffect(() => {
    void SplashScreen.hideAsync();
  }, []);
  return (
    <View style={[styles.error, { backgroundColor: theme.background }]}>
      <Text style={[styles.errorTitle, { color: theme.text }]}>Something went wrong</Text>
      <Text style={[styles.errorBody, { color: theme.textSecondary }]}>
        Your game is saved on this device. Try again, or restart the app if this keeps happening.
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={() => void retry()}
        style={[styles.errorButton, { backgroundColor: theme.accent }]}
      >
        <Text style={[styles.errorButtonText, { color: theme.accentText }]}>Try Again</Text>
      </Pressable>
    </View>
  );
}

export default function RootLayout() {
  const bootstrap = useGameStore((s) => s.bootstrap);
  const ready = useGameStore((s) => s.initialized || s.lastError !== null);
  const themePreference = useGameStore((s) => s.settings.theme);
  const theme = useAppTheme();
  const [fontsLoaded, fontError] = useFonts(Ionicons.font);
  const canShow = ready && (fontsLoaded || fontError !== null);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    if (canShow) void SplashScreen.hideAsync();
  }, [canShow]);

  // Alerts, keyboards and other system UI follow the theme chosen in the app.
  useEffect(() => {
    if (Platform.OS === 'web') return; // Not available in browsers.
    Appearance.setColorScheme(themePreference === 'system' ? 'auto' : themePreference);
  }, [themePreference]);

  // Coming back to the app may cross midnight UTC: refresh streak, daily challenge and free hint.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      const store = useGameStore.getState();
      void store.refresh();
      void store.triggerSync();
    });
    return () => sub.remove();
  }, []);

  return (
    <>
      <StatusBar style={theme.mode === 'dark' ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          // iOS takes the status bar style from the screen; Android from <StatusBar>.
          statusBarStyle: theme.mode === 'dark' ? 'light' : 'dark',
          headerStyle: { backgroundColor: theme.background },
          headerTintColor: theme.text,
          headerShadowVisible: false,
          headerBackButtonDisplayMode: 'minimal',
          contentStyle: { backgroundColor: theme.background },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="onboarding" options={{ headerShown: false }} />
        <Stack.Screen name="game" options={{ headerShown: false }} />
        <Stack.Screen name="settings" options={{ title: 'Settings' }} />
        <Stack.Screen name="+not-found" options={{ title: 'Not Found' }} />
      </Stack>
      <DialogHost />
    </>
  );
}

const styles = StyleSheet.create({
  error: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 14 },
  errorTitle: { fontSize: 22, fontWeight: '800', textAlign: 'center' },
  errorBody: { fontSize: 15, lineHeight: 22, textAlign: 'center' },
  errorButton: { borderRadius: 999, paddingVertical: 14, paddingHorizontal: 32, marginTop: 6 },
  errorButtonText: { fontSize: 16, fontWeight: '700' },
});
