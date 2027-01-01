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
  utcDateString,
  type ActiveGameState,
  type HintGateState,
} from '../domain/gameplay';
import {
  generateDailyPuzzleAsync,
  generatePuzzleAsync,
  getDailyChallengeMeta,
  type Difficulty,
  type Digit,
  type GeneratedPuzzle,
  type HintStep,
} from '../domain/sudoku';
import {
  computeLevelProgress,
  deriveStatistics,
  difficultiesUnlockedBetween,
  evaluateUnlockedAchievements,
  isDifficultyUnlocked,
  UNLOCK_LEVEL_BY_DIFFICULTY,
  type CompletedGameSummary,
  type PlayerStatistics,
} from '../domain/progression';
import { DEFAULT_APP_SETTINGS, type AppSettings } from '../data/repositories/settingsRepository';
import type { FinalizeGameParams } from '../data/repositories/gameRepository';
import type { LocalPlayer } from '../data/repositories/playerRepository';
import type { SqlExecutor } from '../data/sqlite/database';
import { getAppContainer, type AppContainer } from '../app/container';
import { DIFFICULTY_LABELS } from '../shared/difficulty';
import type { ProviderCredential } from '../services/auth/types';
import { signOutOfProvider } from '../services/auth/providerSession';
import { generateUuid } from '../shared/utils';

export type DigitResult = 'ok' | 'mistake' | 'completed' | 'failed' | 'ignored';
/** `signed_out`: the account is linked, but the session ended and needs a new sign-in. */
export type SyncStatus = 'idle' | 'syncing' | 'failed' | 'signed_out';
export type DailyStatus = 'new' | 'in_progress' | 'completed';

interface GameStoreState {
  initialized: boolean;
  /** Bootstrapping or generating a puzzle. */
  loading: boolean;
  player: LocalPlayer | null;
  settings: AppSettings;
  activeGame: ActiveGameState | null;
  /** Unfinished games on this device, most recently played first (at most one per slot). */
  inProgressGames: ActiveGameState[];
  completedGames: CompletedGameSummary[];
  statistics: PlayerStatistics;
  unlockedAchievementIds: string[];
  /** Achievements earned by the game that just ended. */
  newAchievementIds: string[];
  /** Difficulties unlocked by the game that just ended. */
  newDifficulties: Difficulty[];
  selectedIndex: number | null;
  notesMode: boolean;
  hintGate: HintGateState;
  rewardedAdsAvailable: boolean;
  pendingHintPreview: HintStep | null;
  /** Hint that was just placed; its explanation is on screen. */
  appliedHint: HintStep | null;
  hintBusy: boolean;
  pendingSyncCount: number;
  syncStatus: SyncStatus;
  lastSyncAt: string | null;
  /** Startup or puzzle generation failure. */
  lastError: string | null;
  /** The latest autosave failed, so progress may not survive a restart. */
  saveFailed: boolean;

  bootstrap: () => Promise<void>;
  /** Reloads anything that changes with time (new UTC day) or outside the current screen. */
  refresh: () => Promise<void>;
  completeOnboarding: () => Promise<void>;
  /** Fails with `lastError` if the player's level has not unlocked `difficulty` yet. */
  startNewGame: (difficulty: Difficulty) => Promise<boolean>;
  /** Opens today's challenge: resumes it, starts it, or returns false once it has been solved. */
  startDailyChallenge: () => Promise<boolean>;
  openGame: (gameId: string) => boolean;
  selectCell: (index: number | null) => void;
  toggleNotesMode: () => void;
  enterDigit: (digit: Digit) => Promise<DigitResult>;
  eraseSelectedCell: () => void;
  undo: () => void;
  redo: () => void;
  pause: () => void;
  resume: () => void;
  tick: () => void;
  saveProgress: () => Promise<void>;
  openHintPreview: () => Promise<void>;
  dismissHint: () => void;
  applyPreviewedHint: () => Promise<{ ok: boolean; error?: string }>;
  watchRewardedAdForHint: () => Promise<void>;
  updateSetting: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => Promise<void>;
  resetLocalData: () => Promise<void>;
  /** Does nothing for guests. `force` skips the retry delay after earlier failures. */
  triggerSync: (force?: boolean) => Promise<void>;
  /** Links this device to an account, uploads local progress and restores the account's games. */
  signIn: (credential: ProviderCredential) => Promise<void>;
  signOut: () => Promise<void>;
  deleteCloudAccount: () => Promise<void>;
}

const TIMER_SAVE_INTERVAL_SECONDS = 5;

const nowIso = () => new Date().toISOString();

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

export function getDailyStatus(
  inProgress: readonly ActiveGameState[],
  completed: readonly CompletedGameSummary[],
  today: string = utcDateString(),
): DailyStatus {
  const { puzzleId } = getDailyChallengeMeta(today);
  if (completed.some((g) => g.puzzleId === puzzleId && g.outcome === 'completed')) return 'completed';
  return inProgress.some((g) => g.puzzleId === puzzleId) ? 'in_progress' : 'new';
}

export const useGameStore = create<GameStoreState>((set, get) => {
  /**
   * Moves update the UI synchronously and are then written in call order, so fast taps can
   * neither overwrite each other nor wait for the disk.
   */
  let writeTail: Promise<unknown> = Promise.resolve();
  const write = (task: (c: AppContainer) => Promise<unknown>): Promise<boolean> => {
    const result = writeTail.then(async () => {
      try {
        await task(await getAppContainer());
        if (get().saveFailed) set({ saveFailed: false });
        return true;
      } catch {
        set({ saveFailed: true });
        return false;
      }
    });
    writeTail = result;
    return result;
  };

  const updateGame = (next: ActiveGameState): void => {
    if (next === get().activeGame) return;
    set({ activeGame: next });
    void write((c) => c.gameRepo.saveActiveGame(next));
  };

  const finalizeParams = (
    state: ActiveGameState,
    outcome: 'completed' | 'failed',
    endedAt: string,
  ): FinalizeGameParams => ({
    state,
    outcome,
    resultEventId: generateUuid(),
    xpEventId: outcome === 'completed' ? generateUuid() : undefined,
    endedAt,
  });

  const loadProgress = async (c: AppContainer) => {
    const [completedGames, inProgressGames, pendingSyncCount, lastSyncAt] = await Promise.all([
      c.gameRepo.listCompletedGames(),
      c.gameRepo.listInProgressGames(),
      c.syncRepo.countPending(),
      c.syncRepo.getMetadata('last_sync_at'),
    ]);
    const statistics = deriveStatistics(completedGames);
    return {
      completedGames,
      inProgressGames,
      pendingSyncCount,
      lastSyncAt,
      statistics,
      unlockedAchievementIds: evaluateUnlockedAchievements(statistics),
    };
  };

  const loadHintGate = async (c: AppContainer) => {
    const [hintGate, rewardedAdsAvailable] = await Promise.all([
      c.entitlementService.refreshHintGateState(),
      c.entitlementService.canOfferRewardedAd(),
    ]);
    return { hintGate, rewardedAdsAvailable };
  };

  /** Reloads derived data after a game ended and reports what it unlocked. */
  const onGameEnded = async (): Promise<void> => {
    const before = new Set(get().unlockedAchievementIds);
    const levelBefore = computeLevelProgress(get().statistics.totalXp).level;
    const progress = await loadProgress(await getAppContainer());
    set({
      ...progress,
      newAchievementIds: progress.unlockedAchievementIds.filter((id) => !before.has(id)),
      newDifficulties: difficultiesUnlockedBetween(
        levelBefore,
        computeLevelProgress(progress.statistics.totalXp).level,
      ),
    });
    void get().triggerSync();
  };

  const showGame = (game: ActiveGameState): void => {
    set({
      activeGame: game,
      selectedIndex: null,
      notesMode: false,
      pendingHintPreview: null,
      appliedHint: null,
      newAchievementIds: [],
      newDifficulties: [],
    });
  };

  const startGame = async (
    generate: () => Promise<GeneratedPuzzle>,
    dailyDate: string | null,
  ): Promise<boolean> => {
    if (get().loading) return false;
    set({ loading: true, lastError: null });
    try {
      const generated = await generate();
      const session = createGameSession({
        id: generateUuid(),
        generated,
        nowIso: nowIso(),
        isDailyChallenge: dailyDate !== null,
        dailyDate,
      });
      await writeTail;
      const c = await getAppContainer();
      await c.gameRepo.startGame(session, generateUuid);
      showGame(session);
      set({ ...(await loadProgress(c)), loading: false, saveFailed: false });
      return true;
    } catch (err) {
      set({ loading: false, lastError: errorMessage(err, 'Could not create a puzzle.') });
      return false;
    }
  };

  const unlink = async (c: AppContainer): Promise<void> => {
    const { player } = get();
    if (player) {
      await c.playerRepo.unlinkToGuest(player.id);
      set({ player: { ...player, cloudPlayerId: null, accountStatus: 'guest', displayName: null } });
    }
    void signOutOfProvider();
    set({ ...(await loadProgress(c)), syncStatus: 'idle' });
    set(await loadHintGate(c));
  };

  return {
    initialized: false,
    loading: false,
    player: null,
    settings: DEFAULT_APP_SETTINGS,
    activeGame: null,
    inProgressGames: [],
    completedGames: [],
    statistics: deriveStatistics([]),
    unlockedAchievementIds: [],
    newAchievementIds: [],
    newDifficulties: [],
    selectedIndex: null,
    notesMode: false,
    hintGate: createInitialHintGateState(),
    rewardedAdsAvailable: false,
    pendingHintPreview: null,
    appliedHint: null,
    hintBusy: false,
    pendingSyncCount: 0,
    syncStatus: 'idle',
    lastSyncAt: null,
    lastError: null,
    saveFailed: false,

    bootstrap: async () => {
      if (get().initialized || get().loading) return;
      set({ loading: true, lastError: null });
      try {
        const c = await getAppContainer();
        const player = await c.playerRepo.getOrCreateGuest(generateUuid);
        const settings = await c.settingsRepo.getSettings();
        await c.gameRepo.closeOrphanedGames(generateUuid, nowIso());
        const progress = await loadProgress(c);
        set({ ...progress, initialized: true, loading: false, player, settings });
        // Hint status may need the network for signed-in players, so it never delays startup.
        set(await loadHintGate(c));
        void get().triggerSync();
      } catch (err) {
        set({ loading: false, lastError: errorMessage(err, 'Failed to open the local database.') });
      }
    },

    refresh: async () => {
      if (!get().initialized) return;
      try {
        await writeTail;
        const c = await getAppContainer();
        set(await loadProgress(c));
        set(await loadHintGate(c));
      } catch {
        // Keep showing the last known values.
      }
    },

    completeOnboarding: () => get().updateSetting('onboardingCompleted', true),

    startNewGame: async (difficulty) => {
      const { level } = computeLevelProgress(get().statistics.totalXp);
      if (!isDifficultyUnlocked(difficulty, level)) {
        set({
          lastError: `${DIFFICULTY_LABELS[difficulty]} unlocks at Level ${UNLOCK_LEVEL_BY_DIFFICULTY[difficulty]}.`,
        });
        return false;
      }
      return startGame(() => generatePuzzleAsync({ difficulty }), null);
    },

    startDailyChallenge: async () => {
      const today = utcDateString();
      const { inProgressGames, completedGames } = get();
      const status = getDailyStatus(inProgressGames, completedGames, today);
      if (status === 'completed') return false;
      if (status === 'in_progress') {
        const { puzzleId } = getDailyChallengeMeta(today);
        return get().openGame(inProgressGames.find((g) => g.puzzleId === puzzleId)!.id);
      }
      return startGame(() => generateDailyPuzzleAsync(today), today);
    },

    openGame: (gameId) => {
      const { activeGame, inProgressGames } = get();
      // The in-memory copy is at least as recent as the stored one.
      const game = activeGame?.id === gameId ? activeGame : inProgressGames.find((g) => g.id === gameId);
      if (!game || (game.status !== 'active' && game.status !== 'paused')) return false;
      const resumed = resumeGame(game, nowIso());
      showGame(resumed);
      void write((c) => c.gameRepo.saveActiveGame(resumed));
      return true;
    },

    selectCell: (index) => set({ selectedIndex: index }),

    toggleNotesMode: () => set((s) => ({ notesMode: !s.notesMode })),

    enterDigit: async (digit) => {
      const { activeGame, selectedIndex, notesMode, settings, hintBusy } = get();
      if (!activeGame || selectedIndex === null || activeGame.status !== 'active' || hintBusy) {
        return 'ignored';
      }
      const at = nowIso();

      if (notesMode) {
        const res = toggleNote(activeGame, selectedIndex, digit, at);
        if (!res.changed) return 'ignored';
        updateGame(res.state);
        return 'ok';
      }

      const res = commitDigit(
        activeGame,
        selectedIndex,
        digit,
        { autoCleanNotes: settings.autoCleanNotes },
        at,
      );
      if (!res.changed) return 'ignored';

      const outcome = res.outcome;
      if (outcome === 'completed' || outcome === 'failed') {
        set({ activeGame: res.state });
        const params = finalizeParams(res.state, outcome, at);
        if (await write((c) => c.gameRepo.finalizeGame(params))) await onGameEnded();
        return outcome;
      }

      updateGame(res.state);
      return res.isMistake ? 'mistake' : 'ok';
    },

    eraseSelectedCell: () => {
      const { activeGame, selectedIndex, hintBusy } = get();
      if (!activeGame || selectedIndex === null || hintBusy) return;
      updateGame(eraseCell(activeGame, selectedIndex, nowIso()).state);
    },

    undo: () => {
      const { activeGame, hintBusy } = get();
      if (activeGame && !hintBusy) updateGame(undoMove(activeGame, nowIso()));
    },

    redo: () => {
      const { activeGame, hintBusy } = get();
      if (activeGame && !hintBusy) updateGame(redoMove(activeGame, nowIso()));
    },

    pause: () => {
      const { activeGame, hintBusy } = get();
      if (activeGame && !hintBusy) updateGame(pauseGame(activeGame, nowIso()));
    },

    resume: () => {
      const { activeGame } = get();
      if (activeGame) updateGame(resumeGame(activeGame, nowIso()));
    },

    tick: () => {
      const { activeGame, hintBusy } = get();
      if (!activeGame || activeGame.status !== 'active' || hintBusy) return;
      const next = tickTimer(activeGame, 1);
      set({ activeGame: next });
      if (next.elapsedSeconds % TIMER_SAVE_INTERVAL_SECONDS === 0) void get().saveProgress();
    },

    saveProgress: async () => {
      const { activeGame } = get();
      if (!activeGame || (activeGame.status !== 'active' && activeGame.status !== 'paused')) return;
      await write((c) => c.gameRepo.saveElapsed(activeGame.id, activeGame.elapsedSeconds));
    },

    openHintPreview: async () => {
      const { activeGame, hintBusy } = get();
      if (!activeGame || activeGame.status !== 'active' || hintBusy) return;
      set({ pendingHintPreview: previewNextHint(activeGame), appliedHint: null });
      try {
        set(await loadHintGate(await getAppContainer()));
      } catch {
        // The last known hint status is still shown.
      }
    },

    dismissHint: () => {
      if (!get().hintBusy) set({ pendingHintPreview: null, appliedHint: null });
    },

    applyPreviewedHint: async () => {
      const { activeGame, pendingHintPreview: hint, hintGate, settings, hintBusy } = get();
      if (!activeGame || !hint || activeGame.status !== 'active' || hintBusy) {
        return { ok: false, error: 'No active hint.' };
      }
      set({ hintBusy: true });
      try {
        const at = nowIso();
        const applied = applyHintToGame(
          activeGame,
          hint,
          { autoCleanNotes: settings.autoCleanNotes },
          at,
        );
        await writeTail;
        const c = await getAppContainer();
        // The board and the hint are committed together: a hint can't be spent without being placed.
        const saveBoard = async (tx: SqlExecutor): Promise<void> => {
          if (applied.outcome === 'completed') {
            await c.gameRepo.writeFinalGame(tx, finalizeParams(applied.state, 'completed', at));
          } else {
            await c.gameRepo.saveActiveGame(applied.state, tx);
          }
        };

        let consumed: { ok: boolean; error?: string };
        if (hintGate.status === 'free_available' && hintGate.entitlementDate) {
          consumed = await c.entitlementService.consumeDailyFreeHint(
            activeGame.id,
            hintGate.entitlementDate,
            saveBoard,
          );
        } else if (hintGate.status === 'reward_available' && hintGate.rewardCreditId) {
          consumed = await c.entitlementService.consumeVerifiedRewardCredit(
            activeGame.id,
            hintGate.rewardCreditId,
            saveBoard,
          );
        } else {
          consumed = { ok: false, error: 'No hint available right now.' };
        }

        if (consumed.ok) {
          set({
            activeGame: applied.state,
            pendingHintPreview: null,
            appliedHint: hint,
            selectedIndex: hint.targetIndex,
          });
          if (applied.outcome === 'completed') await onGameEnded();
          else void get().triggerSync();
        }
        set(await loadHintGate(c));
        return consumed;
      } catch (err) {
        return { ok: false, error: errorMessage(err, 'Could not apply the hint.') };
      } finally {
        set({ hintBusy: false });
      }
    },

    watchRewardedAdForHint: async () => {
      const c = await getAppContainer();
      const platform = Platform.OS === 'ios' ? 'ios' : 'android';
      const result = await c.entitlementService.requestAndVerifyRewardedHint(
        platform,
        (status, message) => set((s) => ({ hintGate: { ...s.hintGate, status, message } })),
      );
      const next = await loadHintGate(c);
      set({
        ...next,
        hintGate: result.verified ? next.hintGate : { ...next.hintGate, message: result.message },
      });
    },

    updateSetting: async (key, value) => {
      set((s) => ({ settings: { ...s.settings, [key]: value } }));
      await write((c) => c.settingsRepo.updateSetting(key, value));
    },

    resetLocalData: async () => {
      const cleared = await write((c) => c.gameRepo.clearAllLocalGameData(utcDateString()));
      if (!cleared) return;
      set({
        activeGame: null,
        selectedIndex: null,
        pendingHintPreview: null,
        appliedHint: null,
        newAchievementIds: [],
        newDifficulties: [],
      });
      await get().refresh();
    },

    triggerSync: async (force = false) => {
      const isLinked = () => get().player?.accountStatus === 'linked';
      try {
        const c = await getAppContainer();
        if (!isLinked()) {
          set({ pendingSyncCount: await c.syncRepo.countPending() });
          return;
        }
        set({ syncStatus: 'syncing' });
        const { status } = await c.syncService.sync(force);
        const progress = await loadProgress(c);
        // The player may have signed out in the meantime.
        set({ ...progress, syncStatus: status === 'synced' || !isLinked() ? 'idle' : status });
      } catch {
        // Background work: events stay in the outbox for the next attempt.
        set({ syncStatus: isLinked() ? 'failed' : 'idle' });
      }
    },

    signIn: async ({ provider, identityToken, nonce, displayName }) => {
      const { player } = get();
      if (!player) throw new Error('The game has not finished loading.');
      const c = await getAppContainer();
      const session = await c.apiClient.exchangeProviderToken(provider, { identityToken, nonce });
      await c.syncService.idle();
      // Link before storing the tokens: nothing can sync until the local data is ready for the account.
      await c.playerRepo.linkCloudAccount(
        player.id,
        session.player.id,
        session.player.displayName ?? displayName ?? null,
      );
      await c.tokenStore.saveTokens(session);
      set({ player: await c.playerRepo.getPlayer() });
      await get().triggerSync(true);
      set(await loadHintGate(c));
    },

    signOut: async () => {
      const c = await getAppContainer();
      await get().triggerSync(true); // Back up the latest results while still signed in.
      await c.apiClient.logout();
      await c.syncService.idle();
      await unlink(c);
    },

    deleteCloudAccount: async () => {
      const c = await getAppContainer();
      await c.apiClient.deleteAccount();
      await c.syncService.idle();
      await c.gameRepo.detachFromDeletedAccount(generateUuid, utcDateString());
      await unlink(c);
    },
  };
});
