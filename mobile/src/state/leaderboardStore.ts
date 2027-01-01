import { create } from 'zustand';
import { getAppContainer } from '../app/container';
import type { ApiClient, LeaderboardOverview, RevealedVoucher } from '../services/api/apiClient';
import { useGameStore } from './gameStore';

interface LeaderboardState {
  overview: LeaderboardOverview | null;
  /** The account `overview` belongs to. */
  accountId: string | null;
  loading: boolean;
  failed: boolean;
  load: () => Promise<void>;
  /** Runs a change and shows its result. Rejects if it failed. */
  run: (action: (api: ApiClient) => Promise<LeaderboardOverview>) => Promise<void>;
  /** Turns a coupon into extra hints on this account. */
  redeem: (couponId: string) => Promise<void>;
  /** Fetches the code of an approved voucher. It is only kept in memory. */
  revealVoucher: (couponId: string) => Promise<RevealedVoucher>;
}

const currentAccount = () => useGameStore.getState().player?.cloudPlayerId ?? null;

export const useLeaderboardStore = create<LeaderboardState>((set, get) => {
  const request = async (action: (api: ApiClient) => Promise<LeaderboardOverview>): Promise<void> => {
    const accountId = currentAccount();
    const { apiClient } = await getAppContainer();
    const overview = await action(apiClient);
    if (accountId === currentAccount()) set({ overview, accountId, failed: false });
  };

  return {
    overview: null,
    accountId: null,
    loading: false,
    failed: false,

    load: async () => {
      if (get().accountId !== currentAccount()) set({ overview: null, accountId: null, failed: false });
      if (get().loading || !currentAccount()) return;
      set({ loading: true });
      try {
        // Count the games that were just finished.
        await useGameStore.getState().triggerSync();
        await request((api) => api.getLeaderboards());
      } catch {
        set({ failed: true });
      } finally {
        set({ loading: false });
      }
    },

    run: request,

    redeem: async (couponId) => {
      await request((api) => api.redeemCoupon(couponId));
      await useGameStore.getState().refresh();
    },

    revealVoucher: async (couponId) => (await getAppContainer()).apiClient.revealVoucher(couponId),
  };
});
