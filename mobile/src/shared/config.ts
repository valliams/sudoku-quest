/**
 * Public build-time configuration. Expo inlines each `process.env.EXPO_PUBLIC_*` expression, so
 * every variable must be written out in full.
 */
const os = process.env.EXPO_OS;

/** Empty in a store build without a configured backend: the app then stays local and guest-only. */
export const API_BASE_URL =
  process.env.EXPO_PUBLIC_API_BASE_URL?.trim() || (__DEV__ ? 'http://localhost:3000/api/v1' : '');

export const GOOGLE_WEB_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim() ?? '';
export const GOOGLE_IOS_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID?.trim() ?? '';

export const GOOGLE_SIGN_IN_ENABLED =
  API_BASE_URL !== '' && GOOGLE_WEB_CLIENT_ID !== '' && (os !== 'ios' || GOOGLE_IOS_CLIENT_ID !== '');
export const APPLE_SIGN_IN_ENABLED =
  API_BASE_URL !== '' && os === 'ios' && process.env.EXPO_PUBLIC_APPLE_SIGN_IN === 'true';
export const SIGN_IN_ENABLED = GOOGLE_SIGN_IN_ENABLED || APPLE_SIGN_IN_ENABLED;
