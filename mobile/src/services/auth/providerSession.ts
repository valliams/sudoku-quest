import { GOOGLE_SIGN_IN_ENABLED } from '../../shared/config';

/** Forgets the Google account chosen on this device, so the next sign-in asks again. */
export async function signOutOfProvider(): Promise<void> {
  if (process.env.EXPO_OS === 'web' || !GOOGLE_SIGN_IN_ENABLED) return;
  try {
    const { GoogleSignin } = await import('@react-native-google-signin/google-signin');
    await GoogleSignin.signOut();
  } catch {
    // The app session has ended either way.
  }
}
