export interface SecureTokenStore {
  getTokens(): Promise<{ accessToken: string; refreshToken: string } | null>;
  saveTokens(tokens: { accessToken: string; refreshToken: string }): Promise<void>;
  clearTokens(): Promise<void>;
}

const ACCESS_KEY = 'sq_access_token';
const REFRESH_KEY = 'sq_refresh_token';

/**
 * Production token store backed by iOS Keychain / Android Keystore via `expo-secure-store`.
 */
export class ExpoSecureTokenStore implements SecureTokenStore {
  async getTokens(): Promise<{ accessToken: string; refreshToken: string } | null> {
    const SecureStore = await import('expo-secure-store');
    const accessToken = await SecureStore.getItemAsync(ACCESS_KEY);
    const refreshToken = await SecureStore.getItemAsync(REFRESH_KEY);
    if (!accessToken || !refreshToken) return null;
    return { accessToken, refreshToken };
  }

  async saveTokens(tokens: { accessToken: string; refreshToken: string }): Promise<void> {
    const SecureStore = await import('expo-secure-store');
    await SecureStore.setItemAsync(ACCESS_KEY, tokens.accessToken);
    await SecureStore.setItemAsync(REFRESH_KEY, tokens.refreshToken);
  }

  async clearTokens(): Promise<void> {
    const SecureStore = await import('expo-secure-store');
    await SecureStore.deleteItemAsync(ACCESS_KEY);
    await SecureStore.deleteItemAsync(REFRESH_KEY);
  }
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ApiClientConfig {
  baseUrl: string;
  tokenStore: SecureTokenStore;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface SyncEventSubmission {
  eventId: string;
  eventType: string;
  schemaVersion: number;
  clientCreatedAt: string;
  payload: Record<string, unknown>;
}

export interface SyncBatchResponse {
  results: Array<{ eventId: string; status: 'accepted' | 'duplicate' | 'rejected'; reason?: string }>;
  nextCursor: string;
  serverTime: string;
}

export interface EntitlementApiResponse {
  entitlementDate: string;
  freeHintAvailable: boolean;
  nextResetAt: string;
  serverTime: string;
  policy: string;
  signatureOrIntegrityToken?: string | null;
}

export interface RewardSessionCreateResponse {
  rewardSessionId: string;
  customData: string;
  expiresAt: string;
  status: 'pending';
}

export interface RewardSessionStatusResponse {
  rewardSessionId: string;
  status: 'pending' | 'verified' | 'expired' | 'rejected';
  hintAvailable: boolean;
  creditId?: string | null;
  grantedAt?: string | null;
  retryAfterSeconds?: number;
}

export class ApiClient {
  private readonly baseUrl: string;
  private readonly tokenStore: SecureTokenStore;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private refreshInFlight: Promise<boolean> | null = null;

  constructor(config: ApiClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/$/, '');
    this.tokenStore = config.tokenStore;
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.timeoutMs = config.timeoutMs ?? 10_000;
  }

  /** `fetch` has no default timeout; a stalled connection must not hang the caller forever. */
  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      return await this.fetchImpl(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  private async request<T>(
    path: string,
    init: RequestInit = {},
    options: { auth?: boolean; idempotencyKey?: string; retryOn401?: boolean } = {},
  ): Promise<T> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...((init.headers as Record<string, string> | undefined) ?? {}),
    };

    if (options.idempotencyKey) {
      headers['Idempotency-Key'] = options.idempotencyKey;
    }

    if (options.auth) {
      const tokens = await this.tokenStore.getTokens();
      if (!tokens) {
        throw new ApiError(401, 'NOT_AUTHENTICATED', 'Sign in required for this request.');
      }
      headers['Authorization'] = `Bearer ${tokens.accessToken}`;
    }

    const res = await this.fetchWithTimeout(`${this.baseUrl}${path}`, {
      ...init,
      headers,
    });

    if (res.status === 401 && options.auth && options.retryOn401 !== false) {
      const refreshed = await this.tryRefreshToken();
      if (refreshed) {
        return this.request<T>(path, init, { ...options, retryOn401: false });
      }
    }

    const text = await res.text();
    const json = text ? (JSON.parse(text) as Record<string, unknown>) : {};

    if (!res.ok) {
      const err = (json['error'] ?? {}) as { code?: string; message?: string; requestId?: string };
      throw new ApiError(
        res.status,
        err.code ?? 'HTTP_ERROR',
        err.message ?? `Request failed with status ${res.status}`,
        err.requestId,
      );
    }

    return json as T;
  }

  private async tryRefreshToken(): Promise<boolean> {
    if (this.refreshInFlight) {
      return this.refreshInFlight;
    }
    this.refreshInFlight = (async () => {
      try {
        const tokens = await this.tokenStore.getTokens();
        if (!tokens?.refreshToken) return false;
        const res = await this.fetchWithTimeout(`${this.baseUrl}/auth/refresh`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken: tokens.refreshToken }),
        });
        if (!res.ok) {
          // Only a definitive rejection ends the session; keep it through outages and rate limits.
          if (res.status === 400 || res.status === 401 || res.status === 403) {
            await this.tokenStore.clearTokens();
          }
          return false;
        }
        const data = (await res.json()) as { accessToken: string; refreshToken: string };
        await this.tokenStore.saveTokens({
          accessToken: data.accessToken,
          refreshToken: data.refreshToken,
        });
        return true;
      } catch {
        return false;
      } finally {
        this.refreshInFlight = null;
      }
    })();
    return this.refreshInFlight;
  }

  async exchangeProviderToken(
    provider: 'google' | 'apple',
    body: { identityToken: string; nonce?: string; guestId?: string; guestLinkProof?: string },
  ): Promise<{ player: { id: string; accountLinked: boolean }; accessToken: string; refreshToken: string; expiresIn: number }> {
    const res = await this.request<{
      player: { id: string; accountLinked: boolean };
      accessToken: string;
      refreshToken: string;
      expiresIn: number;
    }>(`/auth/${provider}/exchange`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
    await this.tokenStore.saveTokens({
      accessToken: res.accessToken,
      refreshToken: res.refreshToken,
    });
    return res;
  }

  async logout(): Promise<void> {
    const tokens = await this.tokenStore.getTokens();
    if (tokens) {
      try {
        await this.request('/auth/logout', {
          method: 'POST',
          body: JSON.stringify({ refreshToken: tokens.refreshToken }),
        });
      } catch {
        // Clear local tokens even if network logout fails.
      }
    }
    await this.tokenStore.clearTokens();
  }

  async deleteAccount(): Promise<void> {
    await this.request('/me', { method: 'DELETE' }, { auth: true });
    await this.tokenStore.clearTokens();
  }

  async uploadSyncEvents(events: SyncEventSubmission[], cursor?: string): Promise<SyncBatchResponse> {
    return this.request<SyncBatchResponse>(
      '/sync/events',
      {
        method: 'POST',
        body: JSON.stringify({ events, cursor }),
      },
      { auth: true },
    );
  }

  async getSyncChanges(cursor?: string): Promise<{ changes: unknown[]; nextCursor: string; serverTime: string }> {
    const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    return this.request(`/sync/changes${query}`, { method: 'GET' }, { auth: true });
  }

  async getHintEntitlement(): Promise<EntitlementApiResponse> {
    return this.request<EntitlementApiResponse>('/hints/entitlement', { method: 'GET' }, { auth: true });
  }

  async claimFreeHint(body: { entitlementDate: string; usageEventId: string; gameId: string }): Promise<{
    claimed: boolean;
    entitlementDate: string;
    usageEventId: string;
  }> {
    return this.request(
      '/hints/free/claim',
      { method: 'POST', body: JSON.stringify(body) },
      { auth: true, idempotencyKey: body.usageEventId },
    );
  }

  async createRewardSession(body: { adUnitId: string; platform: 'ios' | 'android' }, idempotencyKey: string): Promise<RewardSessionCreateResponse> {
    return this.request<RewardSessionCreateResponse>(
      '/ads/reward-sessions',
      { method: 'POST', body: JSON.stringify(body) },
      { auth: true, idempotencyKey },
    );
  }

  async getRewardSessionStatus(rewardSessionId: string): Promise<RewardSessionStatusResponse> {
    return this.request<RewardSessionStatusResponse>(
      `/ads/reward-sessions/${encodeURIComponent(rewardSessionId)}`,
      { method: 'GET' },
      { auth: true },
    );
  }

  async consumeRewardCredit(
    creditId: string,
    body: { usageEventId: string; gameId: string },
  ): Promise<{ consumed: boolean; creditId: string; usageEventId: string }> {
    return this.request(
      `/hints/credits/${encodeURIComponent(creditId)}/consume`,
      { method: 'POST', body: JSON.stringify(body) },
      { auth: true, idempotencyKey: body.usageEventId },
    );
  }

  async getMe(): Promise<{ player: { id: string; accountLinked: boolean; email?: string | null; displayName?: string | null } }> {
    return this.request('/me', { method: 'GET' }, { auth: true });
  }
}
