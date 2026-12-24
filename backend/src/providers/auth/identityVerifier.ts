import { createRemoteJWKSet, errors as joseErrors, jwtVerify, type JWTPayload, type JWTVerifyOptions } from 'jose';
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

/** Tells a bad token (401) apart from an unreachable identity provider (503). */
async function verifyToken(
  token: string,
  jwks: ReturnType<typeof createRemoteJWKSet>,
  options: JWTVerifyOptions,
): Promise<JWTPayload> {
  try {
    return (await jwtVerify(token, jwks, options)).payload;
  } catch (err) {
    const isTokenError =
      err instanceof joseErrors.JOSEError &&
      !(err instanceof joseErrors.JWKSTimeout) &&
      !(err instanceof joseErrors.JWKSInvalid) &&
      err.code !== 'ERR_JOSE_GENERIC'; // Unexpected HTTP response from the key endpoint.
    if (isTokenError) throw Errors.unauthorized('Identity token is invalid or expired.');
    throw Errors.unavailable('IDENTITY_PROVIDER_UNAVAILABLE', 'Could not verify the sign-in right now. Please try again.');
  }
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
      const payload = await verifyToken(identityToken, this.googleJwks, {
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

    const payload = await verifyToken(identityToken, this.appleJwks, {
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
