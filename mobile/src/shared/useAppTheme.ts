import { useColorScheme } from 'react-native';
import { useGameStore } from '../state/gameStore';
import { resolveTheme, type ThemePalette } from './theme';

export function useAppTheme(): ThemePalette {
  const preference = useGameStore((s) => s.settings.theme);
  const scheme = useColorScheme();
  return resolveTheme(preference, scheme === 'dark' ? 'dark' : 'light');
}
