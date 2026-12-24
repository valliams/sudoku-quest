/**
 * AdMob Rewarded-Ad Adapter interface.
 *
 * CRITICAL:
 * The client `earned` callback is strictly a UX signal indicating the user finished
 * watching the video. It MUST NEVER directly grant a hint credit.
 */
export type RewardedAdShowResult =
  | { status: 'earned_ux_only' }
  | { status: 'closed_early' }
  | { status: 'no_fill'; message?: string }
  | { status: 'error'; message: string };

export interface RewardedAdAdapter {
  /** False when no ad SDK is linked; the UI must not offer rewarded hints then. */
  readonly isAvailable: boolean;
  getAdUnitId(platform: 'ios' | 'android'): string;
  showRewardedAd(params: {
    adUnitId: string;
    customData: string;
  }): Promise<RewardedAdShowResult>;
}

/** Official Google AdMob TEST rewarded ad unit IDs (safe for dev/staging only). */
export const GOOGLE_TEST_REWARDED_AD_UNITS = {
  android: 'ca-app-pub-3940256099942544/5224354917',
  ios: 'ca-app-pub-3940256099942544/1712485313',
} as const;

export function resolveRewardedAdUnitId(platform: 'ios' | 'android'): string {
  const configured =
    platform === 'ios'
      ? process.env.EXPO_PUBLIC_ADMOB_IOS_REWARDED_UNIT_ID
      : process.env.EXPO_PUBLIC_ADMOB_ANDROID_REWARDED_UNIT_ID;
  return configured && configured.trim().length > 0
    ? configured.trim()
    : GOOGLE_TEST_REWARDED_AD_UNITS[platform];
}

/**
 * Safe fallback adapter for Expo Go / development environments where the native
 * `react-native-google-mobile-ads` binary module is not linked.
 * Never fabricates rewards.
 */
export class UnavailableRewardedAdAdapter implements RewardedAdAdapter {
  readonly isAvailable = false;

  getAdUnitId(platform: 'ios' | 'android'): string {
    return resolveRewardedAdUnitId(platform);
  }

  async showRewardedAd(): Promise<RewardedAdShowResult> {
    return {
      status: 'no_fill',
      message: 'Rewarded ads require a development/store build with AdMob configured.',
    };
  }
}
