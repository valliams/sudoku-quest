import { openExpoDatabase } from '../data/sqlite/database';
import {
  GameRepository,
  HintRepository,
  PlayerRepository,
  SettingsRepository,
  SyncRepository,
} from '../data/repositories';
import {
  ApiClient,
  BrowserTokenStore,
  ExpoSecureTokenStore,
  type SecureTokenStore,
} from '../services/api/apiClient';
import { API_BASE_URL } from '../shared/config';
import { UnavailableRewardedAdAdapter } from '../services/ads/rewardedAdAdapter';
import { EntitlementService } from '../services/entitlement/entitlementService';
import { SyncService } from '../services/sync/syncService';

export interface AppContainer {
  playerRepo: PlayerRepository;
  gameRepo: GameRepository;
  hintRepo: HintRepository;
  syncRepo: SyncRepository;
  settingsRepo: SettingsRepository;
  tokenStore: SecureTokenStore;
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
      const tokenStore =
        process.env.EXPO_OS === 'web' ? new BrowserTokenStore() : new ExpoSecureTokenStore();
      const apiClient = new ApiClient({ baseUrl: API_BASE_URL, tokenStore });
      const adAdapter = new UnavailableRewardedAdAdapter();

      const isAuthenticated = async () => {
        if (!API_BASE_URL) return false;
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
