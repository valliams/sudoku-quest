import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as AppleAuthentication from 'expo-apple-authentication';
import Ionicons from '@expo/vector-icons/Ionicons';
import {
  APPLE_SIGN_IN_ENABLED,
  GOOGLE_IOS_CLIENT_ID,
  GOOGLE_SIGN_IN_ENABLED,
  GOOGLE_WEB_CLIENT_ID,
} from '../../shared/config';
import { generateUuid } from '../../shared/utils';
import type { ProviderCredential } from '../../services/auth/types';
import type { SignInButtonsProps } from './signInTypes';

/** Returns null when the player cancels. */
async function requestGoogleCredential(): Promise<ProviderCredential | null> {
  // Imported on use: the native module is missing in Expo Go and would crash the screen.
  const { GoogleSignin } = await import('@react-native-google-signin/google-signin');
  GoogleSignin.configure({
    webClientId: GOOGLE_WEB_CLIENT_ID,
    iosClientId: GOOGLE_IOS_CLIENT_ID || undefined,
  });
  await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
  const response = await GoogleSignin.signIn();
  if (response.type === 'cancelled') return null;
  if (!response.data.idToken) throw new Error('Google returned no identity token.');
  return { provider: 'google', identityToken: response.data.idToken };
}

async function requestAppleCredential(): Promise<ProviderCredential | null> {
  const nonce = generateUuid();
  try {
    const { FULL_NAME } = AppleAuthentication.AppleAuthenticationScope;
    const result = await AppleAuthentication.signInAsync({ requestedScopes: [FULL_NAME], nonce });
    if (!result.identityToken) throw new Error('Apple returned no identity token.');
    const name = [result.fullName?.givenName, result.fullName?.familyName].filter(Boolean).join(' ');
    return { provider: 'apple', identityToken: result.identityToken, nonce, displayName: name || null };
  } catch (err) {
    if ((err as { code?: string }).code === 'ERR_REQUEST_CANCELED') return null;
    throw err;
  }
}

export function SignInButtons({ theme, disabled, onCredential, onError }: SignInButtonsProps) {
  const [appleAvailable, setAppleAvailable] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const blocked = disabled || requesting;

  useEffect(() => {
    if (!APPLE_SIGN_IN_ENABLED) return;
    AppleAuthentication.isAvailableAsync().then(setAppleAvailable, () => undefined);
  }, []);

  const run = async (request: () => Promise<ProviderCredential | null>) => {
    if (blocked) return;
    setRequesting(true);
    try {
      const credential = await request();
      if (credential) onCredential(credential);
    } catch {
      onError('Sign-in could not be completed. Please try again.');
    } finally {
      setRequesting(false);
    }
  };

  return (
    <View style={[styles.list, { opacity: blocked ? 0.6 : 1 }]}>
      {appleAvailable ? (
        <AppleAuthentication.AppleAuthenticationButton
          buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
          buttonStyle={
            theme.mode === 'dark'
              ? AppleAuthentication.AppleAuthenticationButtonStyle.WHITE
              : AppleAuthentication.AppleAuthenticationButtonStyle.BLACK
          }
          cornerRadius={12}
          style={styles.apple}
          onPress={() => void run(requestAppleCredential)}
        />
      ) : null}
      {GOOGLE_SIGN_IN_ENABLED ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: blocked }}
          disabled={blocked}
          onPress={() => void run(requestGoogleCredential)}
          style={({ pressed }) => [
            styles.google,
            { borderColor: theme.border, backgroundColor: pressed ? theme.surfaceElevated : theme.surface },
          ]}
        >
          <Ionicons name="logo-google" size={18} color={theme.text} />
          <Text style={[styles.googleText, { color: theme.text }]}>Continue with Google</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: 10 },
  apple: { width: '100%', height: 48 },
  google: {
    minHeight: 48,
    borderWidth: 1,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  googleText: { fontSize: 16, fontWeight: '600' },
});
