import React, { useEffect, useRef } from 'react';
import { View } from 'react-native';
import { GOOGLE_SIGN_IN_ENABLED, GOOGLE_WEB_CLIENT_ID } from '../../shared/config';
import { generateUuid } from '../../shared/utils';
import type { SignInButtonsProps } from './signInTypes';

/** The part of Google Identity Services used here. */
interface GoogleIdentity {
  initialize(options: {
    client_id: string;
    nonce: string;
    callback: (response: { credential: string }) => void;
  }): void;
  renderButton(parent: HTMLElement, options: Record<string, string | number>): void;
}

const SCRIPT_URL = 'https://accounts.google.com/gsi/client';
let scriptPromise: Promise<GoogleIdentity> | null = null;

function loadGoogleIdentity(): Promise<GoogleIdentity> {
  scriptPromise ??= new Promise<GoogleIdentity>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () =>
      resolve((window as unknown as { google: { accounts: { id: GoogleIdentity } } }).google.accounts.id);
    script.onerror = () => {
      scriptPromise = null; // Allow another attempt, e.g. once back online.
      script.remove();
      reject(new Error('Google sign-in could not be loaded.'));
    };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

/** Google only hands ID tokens to websites through the button that it draws itself. */
export function SignInButtons({ theme, disabled, onCredential, onError }: SignInButtonsProps) {
  const container = useRef<React.ComponentRef<typeof View>>(null);
  const handlers = useRef({ onCredential, onError });
  useEffect(() => {
    handlers.current = { onCredential, onError };
  });

  useEffect(() => {
    if (!GOOGLE_SIGN_IN_ENABLED) return;
    let active = true;
    const nonce = generateUuid();
    loadGoogleIdentity().then(
      (google) => {
        const parent = container.current as unknown as HTMLElement | null;
        if (!active || !parent) return;
        google.initialize({
          client_id: GOOGLE_WEB_CLIENT_ID,
          nonce,
          callback: ({ credential }) =>
            handlers.current.onCredential({ provider: 'google', identityToken: credential, nonce }),
        });
        parent.replaceChildren();
        google.renderButton(parent, {
          theme: theme.mode === 'dark' ? 'filled_black' : 'outline',
          text: 'continue_with',
          size: 'large',
          width: 280,
        });
      },
      () => {
        if (active) handlers.current.onError('Google sign-in could not be loaded. Check your connection.');
      },
    );
    return () => {
      active = false;
    };
  }, [theme.mode]);

  return (
    <View
      ref={container}
      style={{ minHeight: 44, alignItems: 'center', opacity: disabled ? 0.6 : 1, pointerEvents: disabled ? 'none' : 'auto' }}
    />
  );
}
