import React from 'react';
import { Platform, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import type { ThemePalette } from '../../shared/theme';

/** Browsers would otherwise draw a teal thumb. The prop only exists in react-native-web. */
const WEB_SWITCH_PROPS = Platform.OS === 'web' ? { activeThumbColor: '#FFFFFF' } : {};

/** Titled card. Rows separate themselves with a line on top. */
export function Section({
  title,
  footer,
  theme,
  children,
}: {
  title: string;
  footer?: string;
  theme: ThemePalette;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={[styles.title, { color: theme.textMuted }]}>
        {title}
      </Text>
      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>{children}</View>
      {footer ? <Text style={[styles.footer, { color: theme.textMuted }]}>{footer}</Text> : null}
    </View>
  );
}

export function ToggleRow({
  label,
  description,
  value,
  onChange,
  theme,
  first,
}: {
  label: string;
  description: string;
  value: boolean;
  onChange: (value: boolean) => void;
  theme: ThemePalette;
  first?: boolean;
}) {
  return (
    <View style={[styles.row, !first && [styles.divider, { borderTopColor: theme.border }]]}>
      <View style={styles.rowText}>
        <Text style={[styles.label, { color: theme.text }]}>{label}</Text>
        <Text style={[styles.description, { color: theme.textSecondary }]}>{description}</Text>
      </View>
      <Switch
        accessibilityLabel={label}
        accessibilityHint={description}
        value={value}
        onValueChange={onChange}
        trackColor={{ true: theme.accent }}
        {...WEB_SWITCH_PROPS}
      />
    </View>
  );
}

export function ActionRow({
  label,
  onPress,
  theme,
  color,
  disabled,
  first,
}: {
  label: string;
  onPress: () => void;
  theme: ThemePalette;
  color?: string;
  disabled?: boolean;
  first?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        !first && [styles.divider, { borderTopColor: theme.border }],
        { backgroundColor: pressed ? theme.surfaceElevated : 'transparent', opacity: disabled ? 0.5 : 1 },
      ]}
    >
      <Text style={[styles.label, { color: color ?? theme.text }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  section: { gap: 8 },
  title: { fontSize: 13, fontWeight: '700', paddingHorizontal: 4 },
  card: { borderRadius: 18, borderWidth: 1, overflow: 'hidden' },
  footer: { fontSize: 13, lineHeight: 18, paddingHorizontal: 4 },
  row: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  divider: { borderTopWidth: StyleSheet.hairlineWidth },
  rowText: { flex: 1, gap: 2 },
  label: { fontSize: 16, fontWeight: '500' },
  description: { fontSize: 13, lineHeight: 18 },
});
