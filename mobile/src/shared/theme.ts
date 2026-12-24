export interface ThemePalette {
  mode: 'light' | 'dark';
  background: string;
  surface: string;
  surfaceElevated: string;
  border: string;
  borderStrong: string;
  cellBorder: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  accentSoft: string;
  accentText: string;
  danger: string;
  dangerSoft: string;
  success: string;
  warning: string;
  cellDefault: string;
  cellSelected: string;
  cellPeer: string;
  cellSameDigit: string;
  cellGivenText: string;
  cellUserText: string;
  cellHintText: string;
  cellConflictBg: string;
  cellConflictText: string;
}

export const LIGHT_THEME: ThemePalette = {
  mode: 'light',
  background: '#F4F6FA',
  surface: '#FFFFFF',
  surfaceElevated: '#EAEFF6',
  border: '#E0E6F0',
  borderStrong: '#1E293B',
  cellBorder: '#B4BFCE',
  text: '#141C2B',
  textSecondary: '#5B687D',
  textMuted: '#8B97AB',
  accent: '#2563EB',
  accentSoft: '#E8F0FE',
  accentText: '#FFFFFF',
  danger: '#DC2626',
  dangerSoft: '#FEE2E2',
  success: '#059669',
  warning: '#D97706',
  cellDefault: '#FFFFFF',
  cellSelected: '#B8D4FE',
  cellPeer: '#ECF2FA',
  cellSameDigit: '#CFE2FF',
  cellGivenText: '#111827',
  cellUserText: '#2563EB',
  cellHintText: '#059669',
  cellConflictBg: '#FEE2E2',
  cellConflictText: '#DC2626',
};

export const DARK_THEME: ThemePalette = {
  mode: 'dark',
  background: '#0E131B',
  surface: '#161E2B',
  surfaceElevated: '#1F2A3C',
  border: '#263347',
  borderStrong: '#94A3B8',
  cellBorder: '#3B4B64',
  text: '#F8FAFC',
  textSecondary: '#94A3B8',
  textMuted: '#64748B',
  accent: '#3B82F6',
  accentSoft: '#192D4E',
  accentText: '#FFFFFF',
  danger: '#F87171',
  dangerSoft: '#3B1C1E',
  success: '#34D399',
  warning: '#FBBF24',
  cellDefault: '#141C28',
  cellSelected: '#234A7C',
  cellPeer: '#1C2636',
  cellSameDigit: '#1F3B63',
  cellGivenText: '#F1F5F9',
  cellUserText: '#60A5FA',
  cellHintText: '#34D399',
  cellConflictBg: '#3B1C1E',
  cellConflictText: '#FCA5A5',
};

export function resolveTheme(
  preference: 'system' | 'light' | 'dark',
  systemScheme: 'light' | 'dark' | null | undefined,
): ThemePalette {
  if (preference === 'dark') return DARK_THEME;
  if (preference === 'light') return LIGHT_THEME;
  return systemScheme === 'dark' ? DARK_THEME : LIGHT_THEME;
}
