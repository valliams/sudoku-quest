import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Coupon, RevealedVoucher } from '../../services/api/apiClient';
import type { ThemePalette } from '../../shared/theme';
import { formatDayLabel } from '../../shared/utils';

const PLACES = ['1st', '2nd', '3rd'];

export function Coupons({
  title,
  coupons,
  codes,
  busy,
  theme,
  onRedeem,
  onShowCode,
}: {
  title: string;
  coupons: Coupon[];
  /** Voucher codes the player asked to see, by coupon ID. */
  codes: Record<string, RevealedVoucher>;
  busy: boolean;
  theme: ThemePalette;
  onRedeem: (coupon: Coupon) => void;
  onShowCode: (coupon: Coupon) => void;
}) {
  if (coupons.length === 0) return null;
  return (
    <View style={styles.list}>
      <Text accessibilityRole="header" style={[styles.title, { color: theme.textMuted }]}>
        {title}
      </Text>
      {coupons.map((coupon) => {
        const premium = coupon.kind === 'premium';
        const { voucher } = coupon;
        const code = codes[coupon.id];
        const firstDay = formatDayLabel(coupon.periodStart);
        const period = coupon.periodType === 'weekly' ? `week of ${firstDay}` : firstDay.split(' ')[0];
        return (
          <View
            key={coupon.id}
            style={[
              styles.card,
              {
                backgroundColor: theme.surface,
                borderColor: premium ? theme.warning : theme.border,
                opacity: coupon.redeemed && !voucher ? 0.6 : 1,
              },
            ]}
          >
            <Text style={styles.icon}>{premium ? '🎖️' : '🎟️'}</Text>
            <View style={styles.text}>
              <Text style={[styles.name, { color: theme.text }]}>
{premium ? 'Premium coupon' : 'Coupon'}:{' '}
                {voucher
                  ? `${voucher.brand} ${voucher.value}`
                  : `${coupon.hints} extra ${coupon.hints === 1 ? 'hint' : 'hints'}`}
              </Text>
              <Text style={[styles.detail, { color: theme.textSecondary }]}>
                {PLACES[coupon.rank - 1] ?? `${coupon.rank}th`} place, {period}
                {voucher?.expiresOn ? `. Use by ${formatDayLabel(voucher.expiresOn)}, ${voucher.expiresOn.slice(0, 4)}` : ''}
              </Text>
              {voucher?.status === 'reviewing' ? (
                <Text style={[styles.detail, { color: theme.warning }]}>
                  We are checking the result. Your code appears here afterwards.
                </Text>
              ) : null}
              {code ? (
                <Text selectable style={[styles.code, { color: theme.text }]}>
                  {code.code}
                  {code.pin ? `\nPIN ${code.pin}` : ''}
                </Text>
              ) : null}
            </View>
            {voucher?.status === 'reviewing' || code ? null : coupon.redeemed && !voucher ? (
              <Text style={[styles.used, { color: theme.textMuted }]}>Used</Text>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={voucher ? `Show ${voucher.brand} code` : `Redeem coupon for ${coupon.hints} extra hints`}
                disabled={busy}
                onPress={() => (voucher ? onShowCode(coupon) : onRedeem(coupon))}
                style={[styles.button, { backgroundColor: theme.accent, opacity: busy ? 0.6 : 1 }]}
              >
                <Text style={[styles.buttonText, { color: theme.accentText }]}>{voucher ? 'Show Code' : 'Redeem'}</Text>
              </Pressable>
            )}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: 8 },
  title: { fontSize: 13, fontWeight: '700', paddingHorizontal: 4 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 18, borderWidth: 1, padding: 14 },
  icon: { fontSize: 24 },
  text: { flex: 1, gap: 2 },
  name: { fontSize: 15, fontWeight: '600' },
  detail: { fontSize: 13 },
  code: { fontSize: 17, fontWeight: '700', letterSpacing: 0.5, marginTop: 6 },
  used: { fontSize: 13, fontWeight: '600' },
  button: { minHeight: 44, borderRadius: 999, paddingHorizontal: 16, justifyContent: 'center' },
  buttonText: { fontSize: 14, fontWeight: '700' },
});
