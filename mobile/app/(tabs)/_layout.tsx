import React from 'react';
import { Tabs } from 'expo-router/js-tabs';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useGameStore } from '../../src/state/gameStore';
import { SIGN_IN_ENABLED } from '../../src/shared/config';
import { useAppTheme } from '../../src/shared/useAppTheme';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

const TABS: { name: string; title: string; label?: string; icon: IconName; header: boolean }[] = [
  { name: 'index', title: 'Home', icon: 'home', header: false },
  { name: 'leaderboard', title: 'Leaderboard', label: 'Ranking', icon: 'trophy', header: true },
  { name: 'statistics', title: 'Statistics', icon: 'stats-chart', header: true },
  { name: 'achievements', title: 'Achievements', label: 'Awards', icon: 'ribbon', header: true },
  { name: 'me', title: 'Me', icon: 'person', header: true },
];

/** Rankings need an account, so a build without sign-in has none to show. */
const HIDDEN_TABS = SIGN_IN_ENABLED || __DEV__ ? [] : ['leaderboard'];

export default function TabsLayout() {
  const theme = useAppTheme();
  const initialized = useGameStore((s) => s.initialized);
  const onboarded = useGameStore((s) => s.settings.onboardingCompleted);

  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: theme.accent,
        tabBarInactiveTintColor: theme.textMuted,
        tabBarStyle: {
          backgroundColor: theme.surface,
          borderTopColor: theme.border,
          // Nothing to navigate to while loading or before the introduction.
          display: initialized && onboarded ? 'flex' : 'none',
        },
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
        headerStyle: { backgroundColor: theme.background },
        headerTintColor: theme.text,
        headerTitleAlign: 'center',
        headerShadowVisible: false,
        sceneStyle: { backgroundColor: theme.background },
      }}
    >
      {TABS.map((tab) => (
        <Tabs.Screen
          key={tab.name}
          name={tab.name}
          options={{
            title: tab.title,
            tabBarLabel: tab.label ?? tab.title, // Five tabs leave little room.
            headerShown: tab.header,
            ...(HIDDEN_TABS.includes(tab.name) ? { href: null } : {}),
            tabBarIcon: ({ focused }) => (
              <Ionicons
                name={focused ? tab.icon : (`${tab.icon}-outline` as IconName)}
                size={22}
                color={focused ? theme.accent : theme.textMuted}
              />
            ),
          }}
        />
      ))}
    </Tabs>
  );
}
