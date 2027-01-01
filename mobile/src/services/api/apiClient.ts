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

/** `expo-secure-store` has no web version; browsers keep the session in this site's own storage. */
export class BrowserTokenStore implements SecureTokenStore {
  async getTokens(): Promise<{ accessToken: string; refreshToken: string } | null> {
    const accessToken = localStorage.getItem(ACCESS_KEY);
    const refreshToken = localStorage.getItem(REFRESH_KEY);
    return accessToken && refreshToken ? { accessToken, refreshToken } : null;
  }

  async saveTokens(tokens: { accessToken: string; refreshToken: string }): Promise<void> {
    localStorage.setItem(ACCESS_KEY, tokens.accessToken);
    localStorage.setItem(REFRESH_KEY, tokens.refreshToken);
  }

  async clearTokens(): Promise<void> {
    localStorage.removeItem(ACCESS_KEY);
    localStorage.removeItem(REFRESH_KEY);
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

export interface AuthSession {
  player: { id: string; accountLinked: boolean; displayName: string | null };
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface SyncChangesResponse {
  changes: SyncEventSubmission[];
  nextCursor: string;
  serverTime: string;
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
  /** Unused extra hints from rewarded ads and coupons, on any device. */
  credits?: { id: string; grantedAt: string }[];
}

export interface LeaderboardEntry {
  rank: number;
  nickname: string;
  trophies: number;
  isMe: boolean;
}

export interface Leaderboard {
  startsAt: string;
  endsAt: string;
  playerCount: number;
  /** The first 100, plus the player if ranked lower. */
  entries: LeaderboardEntry[];
}

export interface Coupon {
  id: string;
  kind: 'normal' | 'premium';
  periodType: 'weekly' | 'monthly';
  periodStart: string;
  rank: number;
  hints: number;
  redeemed: boolean;
  /** Set when the coupon is worth a voucher instead of hints. */
  voucher: { brand: string; value: string; expiresOn: string | null; status: 'reviewing' | 'approved' } | null;
}

export interface RevealedVoucher {
  brand: string;
  value: string;
  code: string;
  pin: string | null;
  expiresOn: string | null;
}

export interface LeaderboardOverview {
  joined: boolean;
  nickname: string | null;
  weekly: Leaderboard | null;
  region: { code: string; name: string } | null;
  monthly: Leaderboard | null;
  coupons: Coupon[];
  /** Whether winners can currently get vouchers. */
  voucherPrizes: { weekly: boolean; monthly: boolean };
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
    // Browsers reject `fetch` when it is called as a method of another object.
    this.fetchImpl = config.fetchImpl ?? ((input, init) => fetch(input, init));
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
        // Signing out while this request was running must not be undone by it.
        const current = await this.tokenStore.getTokens();
        if (current?.refreshToken !== tokens.refreshToken) return current !== null;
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

  /** The caller stores the tokens once the local player is linked to the returned account. */
  async exchangeProviderToken(
    provider: 'google' | 'apple',
    body: { identityToken: string; nonce?: string },
  ): Promise<AuthSession> {
    return this.request<AuthSession>(`/auth/${provider}/exchange`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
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

  async uploadSyncEvents(events: SyncEventSubmission[]): Promise<SyncBatchResponse> {
    return this.request<SyncBatchResponse>(
      '/sync/events',
      {
        method: 'POST',
        body: JSON.stringify({ events }),
      },
      { auth: true },
    );
  }

  async getSyncChanges(cursor?: string): Promise<SyncChangesResponse> {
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

  /** Every leaderboard request answers with the resulting overview. */
  private leaderboardRequest(method: string, path: string, body?: unknown): Promise<LeaderboardOverview> {
    return this.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body) }, { auth: true });
  }

  getLeaderboards = () => this.leaderboardRequest('GET', '/leaderboards');
  joinLeaderboard = () => this.leaderboardRequest('POST', '/leaderboards/membership');
  leaveLeaderboard = () => this.leaderboardRequest('DELETE', '/leaderboards/membership');
  changeNickname = () => this.leaderboardRequest('POST', '/leaderboards/nickname');
  shareDistrict = (position: { latitude: number; longitude: number }) =>
    this.leaderboardRequest('PUT', '/leaderboards/region', position);
  stopSharingDistrict = () => this.leaderboardRequest('DELETE', '/leaderboards/region');
  redeemCoupon = (id: string) => this.leaderboardRequest('POST', `/coupons/${encodeURIComponent(id)}/redeem`);

  async revealVoucher(couponId: string): Promise<RevealedVoucher> {
    return this.request(`/coupons/${encodeURIComponent(couponId)}/voucher`, { method: 'POST' }, { auth: true });
  }

  async getMe(): Promise<{ player: { id: string; accountLinked: boolean; email?: string | null; displayName?: string | null } }> {
    return this.request('/me', { method: 'GET' }, { auth: true });
  }
}
