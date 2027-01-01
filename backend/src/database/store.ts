export type AuthProvider = 'google' | 'apple';
export type Difficulty = 'easy' | 'medium' | 'hard' | 'expert' | 'master';
export type GameOutcome = 'completed' | 'failed' | 'abandoned';
export type RewardSessionStatus = 'pending' | 'verified' | 'expired' | 'rejected';

export interface PlayerRecord {
  id: string;
  createdAt: string;
  updatedAt: string;
  status: 'active' | 'deletion_pending' | 'deleted';
  timezone: string | null;
  profileJson: Record<string, unknown>;
}

export interface AuthIdentityRecord {
  id: string;
  playerId: string;
  provider: AuthProvider;
  providerSubject: string;
  email: string | null;
  createdAt: string;
}

export interface RefreshSessionRecord {
  id: string;
  playerId: string;
  refreshTokenHash: string;
  deviceLabel: string | null;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
}

export interface SyncEventInput {
  eventId: string;
  playerId: string;
  eventType: string;
  schemaVersion: number;
  payload: Record<string, unknown>;
  clientCreatedAt: string;
}

export interface StoredSyncEvent extends SyncEventInput {
  seq: number;
  receivedAt: string;
  processingStatus: 'accepted' | 'duplicate' | 'rejected';
  rejectionCode: string | null;
}

export interface GameRecord {
  id: string;
  playerId: string;
  sourceEventId: string;
  puzzleId: string;
  difficulty: Difficulty;
  outcome: GameOutcome;
  durationSeconds: number;
  mistakes: number;
  hintsUsed: number;
  isDailyChallenge: boolean;
  startedAt: string;
  endedAt: string;
  createdAt: string;
}

export interface ProgressionLedgerEntry {
  id: string;
  playerId: string;
  sourceEventId: string | null;
  entryType: 'xp_earned' | 'achievement_unlocked' | 'streak_update' | 'cosmetic_unlocked';
  referenceId: string | null;
  amount: number | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface AdRewardSessionRecord {
  id: string;
  playerId: string;
  nonceHash: string;
  adProvider: string;
  adUnitId: string;
  platform: 'ios' | 'android';
  status: RewardSessionStatus;
  createdAt: string;
  expiresAt: string;
  verifiedAt: string | null;
  providerTransactionId: string | null;
  providerPayloadHash: string | null;
  rejectionReason: string | null;
}

export interface HintCreditRecord {
  id: string;
  playerId: string;
  source: 'rewarded_ad' | 'coupon';
  rewardSessionId: string | null;
  grantedAt: string;
  consumedAt: string | null;
  consumedByEventId: string | null;
}

export interface HintUsageRecord {
  id: string;
  playerId: string;
  eventId: string;
  gameId: string;
  source: 'daily_free' | 'rewarded';
  entitlementDate: string | null;
  hintCreditId: string | null;
  usedAt: string;
}

export interface DataStore {
  ping(): Promise<void>;

  // Auth & Players
  findOrCreatePlayerByIdentity(params: {
    provider: AuthProvider;
    providerSubject: string;
    email: string | null;
    displayName: string | null;
    nowIso: string;
  }): Promise<{ player: PlayerRecord; identity: AuthIdentityRecord; created: boolean }>;

  getPlayerById(playerId: string): Promise<PlayerRecord | null>;
  getPlayerIdentities(playerId: string): Promise<AuthIdentityRecord[]>;
  updatePlayerProfile(playerId: string, patch: Record<string, unknown>, nowIso: string): Promise<PlayerRecord | null>;

  // Refresh sessions (hashed only)
  createRefreshSession(params: {
    playerId: string;
    refreshTokenHash: string;
    deviceLabel: string | null;
    expiresAt: string;
    nowIso: string;
  }): Promise<RefreshSessionRecord>;

  rotateRefreshSession(params: {
    oldTokenHash: string;
    newTokenHash: string;
    newExpiresAt: string;
    nowIso: string;
  }): Promise<{ playerId: string; session: RefreshSessionRecord } | null>;

  revokeRefreshSession(tokenHash: string, nowIso: string): Promise<boolean>;
  revokeAllPlayerSessions(playerId: string, nowIso: string): Promise<void>;

  // Privacy / Account deletion
  deleteAccount(playerId: string, nowIso: string): Promise<void>;

  // Sync & Event Ingestion
  getSyncCursor(playerId: string): Promise<number>;
  ingestSyncEvent(params: {
    event: SyncEventInput;
    nowIso: string;
    gameRecord?: Omit<GameRecord, 'createdAt'>;
    ledgerEntry?: Omit<ProgressionLedgerEntry, 'createdAt'>;
    freeHintDate?: string;
    freeHintGameId?: string;
  }): Promise<{ status: 'accepted' | 'duplicate' | 'rejected'; rejectionCode?: string; seq: number }>;

  listSyncChanges(playerId: string, afterSeq: number, limit: number): Promise<{ events: StoredSyncEvent[]; nextSeq: number }>;

  // Games / Stats / Achievements
  listGameRecords(playerId: string, limit: number, offset: number): Promise<GameRecord[]>;
  listAllGameRecords(playerId: string): Promise<GameRecord[]>;
  listLedgerEntries(playerId: string): Promise<ProgressionLedgerEntry[]>;

  // Daily Free Hint
  isDailyFreeHintAvailable(playerId: string, entitlementDate: string): Promise<boolean>;
  claimDailyFreeHint(params: {
    playerId: string;
    entitlementDate: string;
    usageEventId: string;
    gameId: string;
    nowIso: string;
  }): Promise<{ outcome: 'claimed' | 'duplicate_event' | 'already_claimed' }>;

  // Rewarded Ads & Credits
  createAdRewardSession(params: {
    id: string;
    playerId: string;
    nonceHash: string;
    adUnitId: string;
    platform: 'ios' | 'android';
    expiresAt: string;
    nowIso: string;
  }): Promise<AdRewardSessionRecord>;

  getAdRewardSessionForPlayer(sessionId: string, playerId: string): Promise<{
    session: AdRewardSessionRecord;
    credit: HintCreditRecord | null;
  } | null>;

  findAdRewardSessionByNonceHash(nonceHash: string): Promise<AdRewardSessionRecord | null>;

  /**
   * Atomically verifies an ad reward session by nonceHash + providerTransactionId
   * and inserts exactly ONE immutable hint credit.
   */
  verifyAdRewardAndGrantCredit(params: {
    nonceHash: string;
    providerTransactionId: string;
    providerPayloadHash: string;
    expectedAdUnitId: string | null;
    nowIso: string;
  }): Promise<{
    outcome: 'verified' | 'duplicate_transaction' | 'session_not_found' | 'session_expired' | 'ad_unit_mismatch' | 'already_rejected';
    credit?: HintCreditRecord;
  }>;

  markAdRewardSessionRejected(nonceHash: string, reason: string, nowIso: string): Promise<void>;

  consumeHintCredit(params: {
    playerId: string;
    creditId: string;
    usageEventId: string;
    gameId: string;
    nowIso: string;
  }): Promise<{
    outcome: 'consumed' | 'duplicate_event' | 'already_consumed' | 'not_found';
  }>;

  countAvailableHintCredits(playerId: string): Promise<number>;
  listAvailableHintCredits(playerId: string): Promise<HintCreditRecord[]>;
}
