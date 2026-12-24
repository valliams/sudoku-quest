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

      const baseUrl = process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:3000/api/v1';
      const apiClient = new ApiClient({ baseUrl, tokenStore });
      const adAdapter = new UnavailableRewardedAdAdapter();

      const isAuthenticated = async () => {
        const tokens = await tokenStore.getTokens();
        return tokens !== null;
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
  }
  return containerPromise;
}
