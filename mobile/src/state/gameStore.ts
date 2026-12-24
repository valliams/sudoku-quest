import { create } from 'zustand';
import { Platform } from 'react-native';
import {
  applyHintToGame,
  commitDigit,
  createGameSession,
  createInitialHintGateState,
  eraseCell,
  pauseGame,
  previewNextHint,
  redoMove,
  resumeGame,
  tickTimer,
  toggleNote,
  undoMove,
  type ActiveGameState,
  type HintGateState,
} from '../domain/gameplay';
import {
  generateDailyPuzzle,
  generatePuzzle,
  type Difficulty,
  type Digit,
  type HintStep,
} from '../domain/sudoku';
import {
  deriveStatistics,
  evaluateUnlockedAchievements,
  type CompletedGameSummary,
  type PlayerStatistics,
} from '../domain/progression';
import { DEFAULT_APP_SETTINGS, type AppSettings } from '../data/repositories/settingsRepository';
import type { LocalPlayer } from '../data/repositories/playerRepository';
import { getAppContainer, type AppContainer } from '../app/container';
import { generateUuid } from '../shared/utils';

interface GameStoreState {
  initialized: boolean;
  loading: boolean;
  player: LocalPlayer | null;
  settings: AppSettings;
  activeGame: ActiveGameState | null;
  completedGames: CompletedGameSummary[];
  statistics: PlayerStatistics;
  unlockedAchievementIds: string[];
  selectedIndex: number | null;
  notesMode: boolean;
  hintGate: HintGateState;
  pendingHintPreview: HintStep | null;
  pendingSyncCount: number;
  lastError: string | null;

  bootstrap: () => Promise<void>;
  completeOnboarding: () => Promise<void>;
  startNewGame: (difficulty: Difficulty) => Promise<void>;
  startDailyChallenge: () => Promise<void>;
  resumeLatestGame: () => Promise<boolean>;
  selectCell: (index: number | null) => void;
  toggleNotesMode: () => void;
  enterDigit: (digit: Digit) => Promise<'ok' | 'mistake' | 'completed' | 'failed' | 'ignored'>;
  eraseSelectedCell: () => Promise<void>;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
  pause: () => Promise<void>;
  resume: () => Promise<void>;
  tick: () => Promise<void>;
  openHintPreview: () => Promise<void>;
  dismissHintPreview: () => void;
  applyPreviewedHint: () => Promise<{ ok: boolean; error?: string }>;
  watchRewardedAdForHint: () => Promise<{ verified: boolean; message: string }>;
  updateSetting: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => Promise<void>;
  resetLocalData: () => Promise<void>;
  refreshHintGate: () => Promise<void>;
  triggerSync: () => Promise<void>;
  signOut: () => Promise<void>;
  deleteCloudAccount: () => Promise<void>;
}

const emptyStats = deriveStatistics([]);

async function getContainer(): Promise<AppContainer> {
  return getAppContainer();
}

export const useGameStore = create<GameStoreState>((set, get) => ({
  initialized: false,
  loading: false,
  player: null,
  settings: DEFAULT_APP_SETTINGS,
  activeGame: null,
  completedGames: [],
  statistics: emptyStats,
  unlockedAchievementIds: [],
  selectedIndex: null,
  notesMode: false,
  hintGate: createInitialHintGateState(),
  pendingHintPreview: null,
  pendingSyncCount: 0,
  lastError: null,

  bootstrap: async () => {
    if (get().initialized) return;
    set({ loading: true, lastError: null });
    try {
      const c = await getContainer();
      const player = await c.playerRepo.getOrCreateGuest(generateUuid);
      const settings = await c.settingsRepo.getSettings();
      const activeGame = await c.gameRepo.getLatestResumableGame();
      const completedGames = await c.gameRepo.listCompletedGames();
      const statistics = deriveStatistics(completedGames);
      const unlockedAchievementIds = evaluateUnlockedAchievements(statistics);
      const pendingSyncCount = await c.syncRepo.countPending();
      const hintGate = await c.entitlementService.refreshHintGateState();

      set({
        initialized: true,
        loading: false,
        player,
        settings,
        activeGame,
        completedGames,
        statistics,
        unlockedAchievementIds,
        hintGate,
        pendingSyncCount,
      });

      // Best-effort background sync (never blocks gameplay).
      void get().triggerSync();
    } catch (err) {
      set({
        loading: false,
        lastError: err instanceof Error ? err.message : 'Failed to initialize local database.',
      });
    }
  },

  completeOnboarding: async () => {
    const c = await getContainer();
    await c.settingsRepo.updateSetting('onboardingCompleted', true);
    set((s) => ({ settings: { ...s.settings, onboardingCompleted: true } }));
  },

  startNewGame: async (difficulty: Difficulty) => {
    set({ loading: true, lastError: null });
    try {
      const c = await getContainer();
      const generated = generatePuzzle({ difficulty });
      const nowIso = new Date().toISOString();
      const session = createGameSession({
        id: generateUuid(),
        generated,
        nowIso,
      });
      await c.gameRepo.saveActiveGame(session);
      set({
        activeGame: session,
        selectedIndex: null,
        notesMode: false,
        pendingHintPreview: null,
        loading: false,
      });
    } catch (err) {
      set({
        loading: false,
        lastError: err instanceof Error ? err.message : 'Could not generate puzzle.',
      });
    }
  },

  startDailyChallenge: async () => {
    set({ loading: true, lastError: null });
    try {
      const c = await getContainer();
      const todayUtc = new Date().toISOString().slice(0, 10);
      const generated = generateDailyPuzzle(todayUtc);
      const nowIso = new Date().toISOString();
      const session = createGameSession({
        id: generateUuid(),
        generated,
        nowIso,
        isDailyChallenge: true,
        dailyDate: todayUtc,
      });
      await c.gameRepo.saveActiveGame(session);
      set({
        activeGame: session,
        selectedIndex: null,
        notesMode: false,
        pendingHintPreview: null,
        loading: false,
      });
    } catch (err) {
      set({
        loading: false,
        lastError: err instanceof Error ? err.message : 'Could not generate daily challenge.',
      });
    }
  },

  resumeLatestGame: async () => {
    const c = await getContainer();
    const game = await c.gameRepo.getLatestResumableGame();
    if (!game) return false;
    const resumed = game.status === 'paused' ? resumeGame(game, new Date().toISOString()) : game;
    await c.gameRepo.saveActiveGame(resumed);
    set({ activeGame: resumed, selectedIndex: null, pendingHintPreview: null });
    return true;
  },

  selectCell: (index) => set({ selectedIndex: index }),

  toggleNotesMode: () => set((s) => ({ notesMode: !s.notesMode })),

  enterDigit: async (digit) => {
    const { activeGame, selectedIndex, notesMode, settings } = get();
    if (!activeGame || selectedIndex === null || activeGame.status !== 'active') {
      return 'ignored';
    }

    const c = await getContainer();
    const nowIso = new Date().toISOString();

    if (notesMode) {
      const res = toggleNote(activeGame, selectedIndex, digit, nowIso);
      if (!res.changed) return 'ignored';
      await c.gameRepo.saveActiveGame(res.state);
      set({ activeGame: res.state });
      return 'ok';
    }

    const res = commitDigit(
      activeGame,
      selectedIndex,
      digit,
      { autoCleanNotes: settings.autoCleanNotes },
      nowIso,
    );
    if (!res.changed) return 'ignored';

    if (res.outcome === 'completed' || res.outcome === 'failed') {
      await c.gameRepo.finalizeGame({
        state: res.state,
        outcome: res.outcome,
        resultEventId: generateUuid(),
        xpEventId: res.outcome === 'completed' ? generateUuid() : undefined,
        endedAt: nowIso,
      });
      const completedGames = await c.gameRepo.listCompletedGames();
      const statistics = deriveStatistics(completedGames);
      const unlockedAchievementIds = evaluateUnlockedAchievements(statistics);
      const pendingSyncCount = await c.syncRepo.countPending();

      set({
        activeGame: res.state,
        completedGames,
        statistics,
        unlockedAchievementIds,
        pendingSyncCount,
      });
      void get().triggerSync();
      return res.outcome;
    }

    await c.gameRepo.saveActiveGame(res.state);
    set({ activeGame: res.state });
    return res.isMistake ? 'mistake' : 'ok';
  },

  eraseSelectedCell: async () => {
    const { activeGame, selectedIndex } = get();
    if (!activeGame || selectedIndex === null) return;
    const res = eraseCell(activeGame, selectedIndex, new Date().toISOString());
    if (!res.changed) return;
    const c = await getContainer();
    await c.gameRepo.saveActiveGame(res.state);
    set({ activeGame: res.state });
  },

  undo: async () => {
    const { activeGame } = get();
    if (!activeGame) return;
    const next = undoMove(activeGame, new Date().toISOString());
    if (next === activeGame) return;
    const c = await getContainer();
    await c.gameRepo.saveActiveGame(next);
    set({ activeGame: next });
  },

  redo: async () => {
    const { activeGame } = get();
    if (!activeGame) return;
    const next = redoMove(activeGame, new Date().toISOString());
    if (next === activeGame) return;
    const c = await getContainer();
    await c.gameRepo.saveActiveGame(next);
    set({ activeGame: next });
  },

  pause: async () => {
    const { activeGame } = get();
    if (!activeGame) return;
    const next = pauseGame(activeGame, new Date().toISOString());
    const c = await getContainer();
    await c.gameRepo.saveActiveGame(next);
    set({ activeGame: next });
  },

  resume: async () => {
    const { activeGame } = get();
    if (!activeGame) return;
    const next = resumeGame(activeGame, new Date().toISOString());
    const c = await getContainer();
    await c.gameRepo.saveActiveGame(next);
    set({ activeGame: next });
  },

  tick: async () => {
    const { activeGame } = get();
    if (!activeGame || activeGame.status !== 'active') return;
    const next = tickTimer(activeGame, 1);
    set({ activeGame: next });
    // Persist timer every 5 seconds to keep writes light while remaining durable.
    if (next.elapsedSeconds % 5 === 0) {
      const c = await getContainer();
      await c.gameRepo.saveActiveGame(next);
    }
  },

  openHintPreview: async () => {
    const { activeGame } = get();
    if (!activeGame || activeGame.status !== 'active') return;
    const c = await getContainer();
    const hintGate = await c.entitlementService.refreshHintGateState();
    const hint = previewNextHint(activeGame);
    set({ hintGate, pendingHintPreview: hint, selectedIndex: hint.targetIndex });
  },

  dismissHintPreview: () => set({ pendingHintPreview: null }),

  applyPreviewedHint: async () => {
    const { activeGame, pendingHintPreview, hintGate, settings } = get();
    if (!activeGame || !pendingHintPreview || activeGame.status !== 'active') {
      return { ok: false, error: 'No active hint preview.' };
    }

    const c = await getContainer();
    if (hintGate.status === 'free_available' && hintGate.entitlementDate) {
      const consumed = await c.entitlementService.consumeDailyFreeHint(activeGame.id, hintGate.entitlementDate);
      if (!consumed.ok) {
        return { ok: false, error: consumed.error };
      }
    } else if (hintGate.status === 'reward_available' && hintGate.rewardCreditId) {
      const consumed = await c.entitlementService.consumeVerifiedRewardCredit(activeGame.id, hintGate.rewardCreditId);
      if (!consumed.ok) {
        return { ok: false, error: consumed.error };
      }
    } else {
      return { ok: false, error: 'No hint available right now.' };
    }

    const nowIso = new Date().toISOString();
    const applied = applyHintToGame(
      activeGame,
      pendingHintPreview,
      { autoCleanNotes: settings.autoCleanNotes },
      nowIso,
    );

    if (applied.outcome === 'completed') {
      await c.gameRepo.finalizeGame({
        state: applied.state,
        outcome: 'completed',
        resultEventId: generateUuid(),
        xpEventId: generateUuid(),
        endedAt: nowIso,
      });
    } else {
      await c.gameRepo.saveActiveGame(applied.state);
    }

    const nextGate = await c.entitlementService.refreshHintGateState();
    const completedGames = await c.gameRepo.listCompletedGames();
    const statistics = deriveStatistics(completedGames);
    const unlockedAchievementIds = evaluateUnlockedAchievements(statistics);
    const pendingSyncCount = await c.syncRepo.countPending();

    set({
      activeGame: applied.state,
      hintGate: nextGate,
      pendingHintPreview: null,
      completedGames,
      statistics,
      unlockedAchievementIds,
      pendingSyncCount,
    });
    void get().triggerSync();
    return { ok: true };
  },

  watchRewardedAdForHint: async () => {
    const c = await getContainer();
    const platform = Platform.OS === 'ios' ? 'ios' : 'android';
    const result = await c.entitlementService.requestAndVerifyRewardedHint(platform, (status, message) => {
      set((s) => ({ hintGate: { ...s.hintGate, status, message } }));
    });
    const nextGate = await c.entitlementService.refreshHintGateState();
    set({ hintGate: nextGate });
    return { verified: result.verified, message: result.message };
  },

  updateSetting: async (key, value) => {
    const c = await getContainer();
    await c.settingsRepo.updateSetting(key, value);
    set((s) => ({ settings: { ...s.settings, [key]: value } }));
  },

  resetLocalData: async () => {
    const c = await getContainer();
    await c.gameRepo.clearAllLocalGameData();
    const hintGate = await c.entitlementService.refreshHintGateState();
    set({
      activeGame: null,
      completedGames: [],
      statistics: deriveStatistics([]),
      unlockedAchievementIds: [],
      selectedIndex: null,
      pendingHintPreview: null,
      pendingSyncCount: 0,
      hintGate,
    });
  },

  refreshHintGate: async () => {
    const c = await getContainer();
    const hintGate = await c.entitlementService.refreshHintGateState();
    set({ hintGate });
  },

  triggerSync: async () => {
    const c = await getContainer();
    await c.syncService.flushOutbox();
    const pendingSyncCount = await c.syncRepo.countPending();
    set({ pendingSyncCount });
  },

  signOut: async () => {
    const c = await getContainer();
    await c.apiClient.logout();
    const player = get().player;
    if (player) {
      await c.playerRepo.unlinkToGuest(player.id);
      set({ player: { ...player, cloudPlayerId: null, accountStatus: 'guest', displayName: null } });
    }
    await get().refreshHintGate();
  },

  deleteCloudAccount: async () => {
    const c = await getContainer();
    await c.apiClient.deleteAccount();
    const player = get().player;
    if (player) {
      await c.playerRepo.unlinkToGuest(player.id);
      set({ player: { ...player, cloudPlayerId: null, accountStatus: 'guest', displayName: null } });
    }
    await get().refreshHintGate();
  },
}));
