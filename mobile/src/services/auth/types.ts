/** Proof of identity from Google or Apple, exchanged for an app session by the backend. */
export interface ProviderCredential {
  provider: 'google' | 'apple';
  identityToken: string;
  /** Set when the token was requested with one. The backend checks that they match. */
  nonce?: string;
  /** Apple only shares the name with the app, not in the token. */
  displayName?: string | null;
}
