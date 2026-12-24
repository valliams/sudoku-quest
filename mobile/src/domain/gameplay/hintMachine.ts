import type { HintEntitlementSnapshot, HintGateEvent, HintGateState } from './types';

export function utcDateString(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function nextUtcMidnightIso(date: Date = new Date()): string {
  const next = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1, 0, 0, 0, 0));
  return next.toISOString();
}

/**
 * Checks whether a cached entitlement snapshot is valid for offline free-hint use.
 * Requires:
 *  - cache has not expired (`now < cacheExpiresAt`)
 *  - snapshot's `entitlementDate` matches the current UTC date (`now`)
 *  - `freeHintAvailable === true`
 */
export function isCachedFreeHintUsableOffline(
  snapshot: HintEntitlementSnapshot | null,
  nowMs: number,
): boolean {
  if (!snapshot) return false;
  if (!snapshot.freeHintAvailable) return false;

  const expiresMs = Date.parse(snapshot.cacheExpiresAt);
  if (!Number.isFinite(expiresMs) || nowMs >= expiresMs) {
    return false;
  }

  const todayUtc = utcDateString(new Date(nowMs));
  return snapshot.entitlementDate === todayUtc;
}

export function createInitialHintGateState(): HintGateState {
  return {
    status: 'unavailable',
    entitlementDate: null,
    nextResetAt: null,
    rewardSessionId: null,
    rewardCreditId: null,
    availableCredits: 0,
    message: null,
  };
}

/**
 * Pure finite state machine for the hint entitlement & rewarded-ad flow.
 *
 * SECURITY INVARIANT:
 * `AD_CLIENT_EARNED_UX_ONLY` transitions ONLY to `pending_verification`.
 * Only `SSV_VERIFIED` (originating from backend polling of verified SSV state)
 * can transition to `reward_available` with a `rewardCreditId`.
 */
export function transitionHintGate(state: HintGateState, event: HintGateEvent): HintGateState {
  switch (event.type) {
    case 'SYNC_FREE_AVAILABLE':
      return {
        status: 'free_available',
        entitlementDate: event.entitlementDate,
        nextResetAt: event.nextResetAt,
        rewardSessionId: null,
        rewardCreditId: null,
        availableCredits: event.availableCredits,
        message: null,
      };

    case 'SYNC_FREE_USED': {
      const hasCredit = event.availableCredits > 0 && Boolean(event.rewardCreditId);
      return {
        status: hasCredit ? 'reward_available' : 'ad_required',
        entitlementDate: event.entitlementDate,
        nextResetAt: event.nextResetAt,
        rewardSessionId: null,
        rewardCreditId: hasCredit ? (event.rewardCreditId ?? null) : null,
        availableCredits: event.availableCredits,
        message: null,
      };
    }

    case 'FREE_HINT_APPLIED': {
      const hasCredit = event.availableCredits > 0 && Boolean(event.rewardCreditId);
      return {
        ...state,
        status: hasCredit ? 'reward_available' : 'ad_required',
        rewardSessionId: null,
        rewardCreditId: hasCredit ? (event.rewardCreditId ?? null) : null,
        availableCredits: event.availableCredits,
        message: null,
      };
    }

    case 'AD_LOAD_STARTED':
      // Never lose an already-available free hint or reward credit if loading starts accidentally.
      if (state.status === 'free_available' || state.status === 'reward_available') {
        return state;
      }
      return {
        ...state,
        status: 'ad_loading',
        message: 'Loading rewarded video…',
      };

    case 'AD_SHOW_STARTED':
      return {
        ...state,
        status: 'ad_showing',
        rewardSessionId: event.rewardSessionId,
        message: null,
      };

    case 'AD_CLIENT_EARNED_UX_ONLY':
      // Client callback is strictly UX-only — MUST NOT grant a hint!
      return {
        ...state,
        status: 'pending_verification',
        message: 'Verifying reward with server…',
      };

    case 'AD_CLOSED_EARLY':
      return {
        ...state,
        status: state.availableCredits > 0 && state.rewardCreditId ? 'reward_available' : 'ad_required',
        rewardSessionId: null,
        message: 'Ad closed early. No hint was granted.',
      };

    case 'AD_NO_FILL':
      return {
        ...state,
        status: state.availableCredits > 0 && state.rewardCreditId ? 'reward_available' : 'unavailable',
        rewardSessionId: null,
        message: event.message ?? 'No rewarded ad available right now. Please try again later.',
      };

    case 'AD_ERROR':
      return {
        ...state,
        status: 'error',
        rewardSessionId: null,
        message: event.message,
      };

    case 'SSV_VERIFIED':
      return {
        ...state,
        status: 'reward_available',
        rewardCreditId: event.rewardCreditId,
        availableCredits: event.availableCredits,
        message: 'Hint reward verified!',
      };

    case 'SSV_REJECTED_OR_EXPIRED':
      return {
        ...state,
        status: state.availableCredits > 0 && state.rewardCreditId ? 'reward_available' : 'error',
        rewardSessionId: null,
        message: event.message,
      };

    case 'REWARD_HINT_APPLIED': {
      const hasMore = event.availableCredits > 0 && Boolean(event.nextRewardCreditId);
      return {
        ...state,
        status: hasMore ? 'reward_available' : 'ad_required',
        rewardSessionId: null,
        rewardCreditId: hasMore ? event.nextRewardCreditId : null,
        availableCredits: event.availableCredits,
        message: null,
      };
    }

    case 'RESET_ERROR':
      if (state.status === 'error' || state.status === 'unavailable') {
        return {
          ...state,
          status: state.availableCredits > 0 && state.rewardCreditId ? 'reward_available' : 'ad_required',
          message: null,
        };
      }
      return state;
  }
}
