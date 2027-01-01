import type { AlongsideWrite, HintRepository } from '../../data/repositories/hintRepository';
import type { ApiClient } from '../api/apiClient';
import type { RewardedAdAdapter } from '../ads/rewardedAdAdapter';
import {
  isCachedFreeHintUsableOffline,
  nextUtcMidnightIso,
  utcDateString,
} from '../../domain/gameplay/hintMachine';
import type { HintEntitlementSnapshot, HintGateState } from '../../domain/gameplay/types';
import { generateUuid } from '../../shared/utils';

const DEFAULT_CACHE_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours bounded offline cache validity

export class EntitlementService {
  constructor(
    private readonly hintRepo: HintRepository,
    private readonly apiClient: ApiClient,
    private readonly adAdapter: RewardedAdAdapter,
    private readonly isAuthenticated: () => Promise<boolean>,
    private readonly nowFn: () => Date = () => new Date(),
  ) {}

  /** Rewarded hints need both an ad SDK and a signed-in account to verify the reward against. */
  async canOfferRewardedAd(): Promise<boolean> {
    return this.adAdapter.isAvailable && (await this.isAuthenticated());
  }

  /**
   * Computes current hint availability.
   * - Signed-in + online: backend authoritative refresh -> updates bounded cache.
   * - Signed-in + offline: falls back to valid unexpired cache matching today's UTC date.
   * - Guest: best-effort local daily ledger (documented limitation across reinstalls/devices).
   */
  async refreshHintGateState(): Promise<HintGateState> {
    const now = this.nowFn();
    const todayUtc = utcDateString(now);
    let credits = await this.hintRepo.getAvailableCredits();
    let firstCreditId = credits[0]?.creditId ?? null;

    const authed = await this.isAuthenticated();
    if (authed) {
      try {
        const remote = await this.apiClient.getHintEntitlement();
        const snapshot: HintEntitlementSnapshot = {
          entitlementDate: remote.entitlementDate,
          freeHintAvailable: remote.freeHintAvailable,
          serverTime: remote.serverTime,
          nextResetAt: remote.nextResetAt,
          fetchedAt: now.toISOString(),
          cacheExpiresAt: new Date(now.getTime() + DEFAULT_CACHE_TTL_MS).toISOString(),
          policy: remote.policy,
          signatureOrIntegrityToken: remote.signatureOrIntegrityToken ?? null,
        };
        await this.hintRepo.saveEntitlementCache(snapshot);
        if (remote.credits) {
          await this.hintRepo.replaceAvailableCredits(remote.credits);
          credits = await this.hintRepo.getAvailableCredits();
          firstCreditId = credits[0]?.creditId ?? null;
        }

        // This device's own usage may not have reached the server yet.
        if (snapshot.freeHintAvailable && !(await this.hintRepo.hasUsedFreeHintOnDate(snapshot.entitlementDate))) {
          return {
            status: 'free_available',
            entitlementDate: snapshot.entitlementDate,
            nextResetAt: snapshot.nextResetAt,
            rewardSessionId: null,
            rewardCreditId: null,
            availableCredits: credits.length,
            message: null,
          };
        }

        return {
          status: firstCreditId ? 'reward_available' : 'ad_required',
          entitlementDate: snapshot.entitlementDate,
          nextResetAt: snapshot.nextResetAt,
          rewardSessionId: null,
          rewardCreditId: firstCreditId,
          availableCredits: credits.length,
          message: null,
        };
      } catch {
        // Offline fallback: accept ONLY unexpired snapshot matching current UTC date.
        const cached = await this.hintRepo.getEntitlementCache();
        const usableOffline = isCachedFreeHintUsableOffline(cached, now.getTime());
        const usedLocally = await this.hintRepo.hasUsedFreeHintOnDate(todayUtc);

        if (usableOffline && !usedLocally) {
          return {
            status: 'free_available',
            entitlementDate: cached!.entitlementDate,
            nextResetAt: cached!.nextResetAt,
            rewardSessionId: null,
            rewardCreditId: null,
            availableCredits: credits.length,
            message: 'Offline cached daily hint available.',
          };
        }

        return {
          status: firstCreditId ? 'reward_available' : 'ad_required',
          entitlementDate: cached?.entitlementDate ?? todayUtc,
          nextResetAt: cached?.nextResetAt ?? nextUtcMidnightIso(now),
          rewardSessionId: null,
          rewardCreditId: firstCreditId,
          availableCredits: credits.length,
          message: 'Connect online to refresh hint status or earn a rewarded hint.',
        };
      }
    }

    // Guest mode: best-effort local daily free hint (no network required).
    const usedToday = await this.hintRepo.hasUsedFreeHintOnDate(todayUtc);
    return {
      status: !usedToday ? 'free_available' : firstCreditId ? 'reward_available' : 'ad_required',
      entitlementDate: todayUtc,
      nextResetAt: nextUtcMidnightIso(now),
      rewardSessionId: null,
      rewardCreditId: !usedToday ? null : firstCreditId,
      availableCredits: credits.length,
      message: null,
    };
  }

  /**
   * Consumes the daily free hint locally (and online if signed in & reachable).
   * Called strictly when a hint is actually applied to the board.
   */
  async consumeDailyFreeHint(
    gameId: string,
    entitlementDate: string,
    alongside?: AlongsideWrite,
  ): Promise<{ ok: boolean; error?: string }> {
    const nowIso = this.nowFn().toISOString();
    const usageEventId = generateUuid();

    const localRes = await this.hintRepo.recordDailyFreeHintUsage({
      usageEventId,
      gameId,
      entitlementDate,
      consumedAt: nowIso,
    }, alongside);

    if (localRes.alreadyUsed) {
      return { ok: false, error: 'Daily free hint has already been used today.' };
    }

    // Best-effort immediate server claim when authenticated; outbox handles offline retry.
    void this.notifyServer(() => this.apiClient.claimFreeHint({ entitlementDate, usageEventId, gameId }));

    return { ok: true };
  }

  /**
   * Consumes a single server-verified reward credit when applying a hint.
   */
  async consumeVerifiedRewardCredit(
    gameId: string,
    creditId: string,
    alongside?: AlongsideWrite,
  ): Promise<{ ok: boolean; error?: string }> {
    const nowIso = this.nowFn().toISOString();
    const usageEventId = generateUuid();

    const localRes = await this.hintRepo.consumeRewardCredit({
      creditId,
      usageEventId,
      gameId,
      consumedAt: nowIso,
    }, alongside);

    if (!localRes.consumed) {
      return { ok: false, error: 'Reward hint credit is no longer available.' };
    }

    void this.notifyServer(() => this.apiClient.consumeRewardCredit(creditId, { usageEventId, gameId }));

    return { ok: true };
  }

  /** Best effort and never awaited by gameplay; the sync outbox carries the same event. */
  private async notifyServer(send: () => Promise<unknown>): Promise<void> {
    try {
      if (await this.isAuthenticated()) await send();
    } catch {
      // The outbox retries.
    }
  }

  /**
   * Executes the full rewarded-ad flow:
   * 1. Create a backend reward session with one-time opaque customData nonce.
   * 2. Show AdMob rewarded ad with that customData.
   * 3. Treat client earned callback strictly as UX signal (pending_verification).
   * 4. Poll backend reward session until SSV verification succeeds, fails, or times out.
   */
  async requestAndVerifyRewardedHint(
    platform: 'ios' | 'android',
    onStateChange?: (status: HintGateState['status'], message: string | null) => void,
  ): Promise<{ verified: boolean; creditId?: string; message: string }> {
    const authed = await this.isAuthenticated();
    if (!authed) {
      return {
        verified: false,
        message: 'Sign in with Google or Apple to unlock extra rewarded-ad hints. Your daily free hint remains available as a guest.',
      };
    }

    onStateChange?.('ad_loading', 'Preparing rewarded video…');
    const adUnitId = this.adAdapter.getAdUnitId(platform);

    let session;
    try {
      session = await this.apiClient.createRewardSession({ adUnitId, platform }, generateUuid());
    } catch {
      onStateChange?.('error', 'Could not reach server to start reward session. Free hint preserved.');
      return { verified: false, message: 'Unable to start reward session while offline.' };
    }

    onStateChange?.('ad_showing', null);
    const adResult = await this.adAdapter.showRewardedAd({
      adUnitId,
      customData: session.customData,
    });

    if (adResult.status === 'closed_early') {
      onStateChange?.('ad_required', 'Ad closed early. No hint was granted.');
      return { verified: false, message: 'Ad closed early. No hint was granted.' };
    }
    if (adResult.status === 'no_fill') {
      const msg = adResult.message ?? 'No ad available right now.';
      onStateChange?.('unavailable', msg);
      return { verified: false, message: msg };
    }
    if (adResult.status === 'error') {
      onStateChange?.('error', adResult.message);
      return { verified: false, message: adResult.message };
    }

    // Client callback is UX-only. Poll backend for cryptographic SSV verification.
    onStateChange?.('pending_verification', 'Verifying reward with server…');

    const maxPolls = 6;
    for (let i = 0; i < maxPolls; i++) {
      try {
        const status = await this.apiClient.getRewardSessionStatus(session.rewardSessionId);
        if (status.status === 'verified' && status.hintAvailable && status.creditId) {
          await this.hintRepo.upsertVerifiedCredit({
            creditId: status.creditId,
            rewardSessionId: session.rewardSessionId,
            grantedAt: status.grantedAt ?? this.nowFn().toISOString(),
          });
          onStateChange?.('reward_available', 'Hint reward verified!');
          return { verified: true, creditId: status.creditId, message: 'Hint reward verified!' };
        }
        if (status.status === 'rejected' || status.status === 'expired') {
          onStateChange?.('error', 'Reward verification failed or expired.');
          return { verified: false, message: 'Reward verification failed or expired.' };
        }
        const waitMs = Math.min(5000, Math.max(1000, (status.retryAfterSeconds ?? 2) * 1000));
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      } catch {
        // Bounded retry on transient poll error.
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }

    onStateChange?.('pending_verification', 'Verification is taking longer than expected. Check back shortly.');
    return { verified: false, message: 'Reward verification pending. No hint granted yet.' };
  }
}
