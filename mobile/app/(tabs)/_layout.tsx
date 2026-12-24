import React from 'react';
import { Tabs } from 'expo-router/js-tabs';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useGameStore } from '../../src/state/gameStore';
import { useAppTheme } from '../../src/shared/useAppTheme';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

const TABS: { name: string; title: string; icon: IconName; header: boolean }[] = [
  { name: 'index', title: 'Home', icon: 'home', header: false },
  { name: 'statistics', title: 'Statistics', icon: 'stats-chart', header: true },
  { name: 'achievements', title: 'Achievements', icon: 'ribbon', header: true },
  { name: 'me', title: 'Me', icon: 'person', header: true },
];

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
            headerShown: tab.header,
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
