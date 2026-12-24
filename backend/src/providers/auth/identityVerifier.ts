import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { AppConfig } from '../../config/env.js';
import type { AuthProvider } from '../../database/store.js';
import { Errors } from '../../shared/errors/appError.js';

export interface VerifiedIdentity {
  provider: AuthProvider;
  subject: string;
  email: string | null;
  displayName: string | null;
}

export interface IdentityTokenVerifier {
  verify(provider: AuthProvider, identityToken: string, nonce?: string): Promise<VerifiedIdentity>;
}

export class JwksIdentityTokenVerifier implements IdentityTokenVerifier {
  private readonly googleJwks: ReturnType<typeof createRemoteJWKSet>;
  private readonly appleJwks: ReturnType<typeof createRemoteJWKSet>;

  constructor(private readonly config: AppConfig) {
    this.googleJwks = createRemoteJWKSet(new URL(config.google.jwksUrl));
    this.appleJwks = createRemoteJWKSet(new URL(config.apple.jwksUrl));
  }

  async verify(provider: AuthProvider, identityToken: string, nonce?: string): Promise<VerifiedIdentity> {
    if (provider === 'google') {
      if (this.config.google.clientIds.length === 0) {
        throw Errors.badRequest('PROVIDER_NOT_CONFIGURED', 'Google Sign-In is not configured on this server.');
      }
      const { payload } = await jwtVerify(identityToken, this.googleJwks, {
        issuer: ['https://accounts.google.com', 'accounts.google.com'],
        audience: this.config.google.clientIds,
      });
      if (!payload.sub) {
        throw Errors.unauthorized('Google identity token is missing subject.');
      }
      if (nonce && payload['nonce'] !== nonce) {
        throw Errors.unauthorized('Google identity token nonce mismatch.');
      }
      return {
        provider: 'google',
        subject: payload.sub,
        email: typeof payload['email'] === 'string' ? payload['email'] : null,
        displayName: typeof payload['name'] === 'string' ? payload['name'] : null,
      };
    }

    const { payload } = await jwtVerify(identityToken, this.appleJwks, {
      issuer: 'https://appleid.apple.com',
      audience: this.config.apple.bundleId,
    });
    if (!payload.sub) {
      throw Errors.unauthorized('Apple identity token is missing subject.');
    }
    if (nonce && payload['nonce'] !== nonce) {
      throw Errors.unauthorized('Apple identity token nonce mismatch.');
    }
    return {
      provider: 'apple',
      subject: payload.sub,
      email: typeof payload['email'] === 'string' ? payload['email'] : null,
      displayName: null,
    };
  }
}
