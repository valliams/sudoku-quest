import { openExpoDatabase } from '../data/sqlite/database';
import {
  GameRepository,
  HintRepository,
  PlayerRepository,
  SettingsRepository,
  SyncRepository,
} from '../data/repositories';
import { ApiClient, ExpoSecureTokenStore } from '../services/api/apiClient';
import { UnavailableRewardedAdAdapter } from '../services/ads/rewardedAdAdapter';
import { EntitlementService } from '../services/entitlement/entitlementService';
import { SyncService } from '../services/sync/syncService';

export interface AppContainer {
  playerRepo: PlayerRepository;
  gameRepo: GameRepository;
  hintRepo: HintRepository;
  syncRepo: SyncRepository;
  settingsRepo: SettingsRepository;
  tokenStore: ExpoSecureTokenStore;
  apiClient: ApiClient;
  syncService: SyncService;
  entitlementService: EntitlementService;
}

let containerPromise: Promise<AppContainer> | null = null;

export function getAppContainer(): Promise<AppContainer> {
  if (!containerPromise) {
    containerPromise = (async () => {
      const db = await openExpoDatabase();
      const playerRepo = new PlayerRepository(db);
      const gameRepo = new GameRepository(db);
      const hintRepo = new HintRepository(db);
      const syncRepo = new SyncRepository(db);
      const settingsRepo = new SettingsRepository(db);
      const tokenStore = new ExpoSecureTokenStore();

      // Without a configured backend a store build stays a purely local, guest-only app.
      const configuredUrl = process.env.EXPO_PUBLIC_API_BASE_URL?.trim();
      const baseUrl = configuredUrl || (__DEV__ ? 'http://localhost:3000/api/v1' : '');
      const apiClient = new ApiClient({ baseUrl, tokenStore });
      const adAdapter = new UnavailableRewardedAdAdapter();

      const isAuthenticated = async () => {
        if (!baseUrl) return false;
        try {
          return (await tokenStore.getTokens()) !== null;
        } catch {
          return false; // An unreadable keychain must not block offline play.
        }
      };

      const syncService = new SyncService(syncRepo, apiClient, isAuthenticated);
      const entitlementService = new EntitlementService(hintRepo, apiClient, adAdapter, isAuthenticated);

      return {
        playerRepo,
        gameRepo,
        hintRepo,
        syncRepo,
        settingsRepo,
        tokenStore,
        apiClient,
        syncService,
        entitlementService,
      };
    })();
    // Do not cache a failure, otherwise "Retry" could never succeed.
    containerPromise.catch(() => {
      containerPromise = null;
    });
  }
  return containerPromise;
}
