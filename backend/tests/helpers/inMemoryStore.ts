import crypto from 'node:crypto';
import type {
  AdRewardSessionRecord,
  AuthIdentityRecord,
  AuthProvider,
  DataStore,
  GameRecord,
  HintCreditRecord,
  HintUsageRecord,
  PlayerRecord,
  ProgressionLedgerEntry,
  RefreshSessionRecord,
  StoredSyncEvent,
  SyncEventInput,
} from '../../src/database/store.js';

/**
 * Transactional in-memory DataStore implementing the exact uniqueness and
 * idempotency invariants of PostgreSQL (`001_initial_schema.sql`) for fast
 * deterministic backend integration testing.
 */
export class InMemoryStore implements DataStore {
  private players = new Map<string, PlayerRecord>();
  private identities = new Map<string, AuthIdentityRecord>();
  private refreshSessions = new Map<string, RefreshSessionRecord>();
  private syncEvents = new Map<string, StoredSyncEvent>();
  private syncSeq = 0;
  private syncCursors = new Map<string, number>();
  private gameRecords = new Map<string, GameRecord>();
  private ledgerEntries = new Map<string, ProgressionLedgerEntry>();
  private dailyEntitlements = new Map<string, string | null>(); // `${playerId}:${date}` -> claimedAt
  private rewardSessions = new Map<string, AdRewardSessionRecord>();
  private hintCredits = new Map<string, HintCreditRecord>();
  private hintUsage = new Map<string, HintUsageRecord>();

  async ping(): Promise<void> {}

  async findOrCreatePlayerByIdentity(params: {
    provider: AuthProvider;
    providerSubject: string;
    email: string | null;
    displayName: string | null;
    nowIso: string;
  }) {
    const key = `${params.provider}:${params.providerSubject}`;
    const existing = this.identities.get(key);
    if (existing) {
      return {
        player: this.players.get(existing.playerId)!,
        identity: existing,
        created: false,
      };
    }

    const player: PlayerRecord = {
      id: crypto.randomUUID(),
      createdAt: params.nowIso,
      updatedAt: params.nowIso,
      status: 'active',
      timezone: null,
      profileJson: params.displayName ? { displayName: params.displayName } : {},
    };
    this.players.set(player.id, player);

    const identity: AuthIdentityRecord = {
      id: crypto.randomUUID(),
      playerId: player.id,
      provider: params.provider,
      providerSubject: params.providerSubject,
      email: params.email,
      createdAt: params.nowIso,
    };
    this.identities.set(key, identity);
    this.syncCursors.set(player.id, 0);

    return { player, identity, created: true };
  }

  async getPlayerById(playerId: string) {
    return this.players.get(playerId) ?? null;
  }

  async getPlayerIdentities(playerId: string) {
    return Array.from(this.identities.values()).filter((i) => i.playerId === playerId);
  }

  async updatePlayerProfile(playerId: string, patch: Record<string, unknown>, nowIso: string) {
    const player = this.players.get(playerId);
    if (!player) return null;
    const updated: PlayerRecord = {
      ...player,
      profileJson: { ...player.profileJson, ...patch },
      updatedAt: nowIso,
    };
    this.players.set(playerId, updated);
    return updated;
  }

  async createRefreshSession(params: {
    playerId: string;
    refreshTokenHash: string;
    deviceLabel: string | null;
    expiresAt: string;
    nowIso: string;
  }) {
    const session: RefreshSessionRecord = {
      id: crypto.randomUUID(),
      playerId: params.playerId,
      refreshTokenHash: params.refreshTokenHash,
      deviceLabel: params.deviceLabel,
      createdAt: params.nowIso,
      expiresAt: params.expiresAt,
      revokedAt: null,
    };
    this.refreshSessions.set(session.refreshTokenHash, session);
    return session;
  }

  async rotateRefreshSession(params: {
    oldTokenHash: string;
    newTokenHash: string;
    newExpiresAt: string;
    nowIso: string;
  }) {
    const existing = this.refreshSessions.get(params.oldTokenHash);
    if (!existing) return null;

    if (existing.revokedAt !== null || Date.parse(existing.expiresAt) <= Date.parse(params.nowIso)) {
      if (existing.revokedAt !== null) {
        await this.revokeAllPlayerSessions(existing.playerId, params.nowIso);
      }
      return null;
    }

    existing.revokedAt = params.nowIso;
    const next = await this.createRefreshSession({
      playerId: existing.playerId,
      refreshTokenHash: params.newTokenHash,
      deviceLabel: existing.deviceLabel,
      expiresAt: params.newExpiresAt,
      nowIso: params.nowIso,
    });
    return { playerId: existing.playerId, session: next };
  }

  async revokeRefreshSession(tokenHash: string, nowIso: string) {
    const s = this.refreshSessions.get(tokenHash);
    if (!s || s.revokedAt !== null) return false;
    s.revokedAt = nowIso;
    return true;
  }

  async revokeAllPlayerSessions(playerId: string, nowIso: string) {
    for (const s of this.refreshSessions.values()) {
      if (s.playerId === playerId && s.revokedAt === null) {
        s.revokedAt = nowIso;
      }
    }
  }

  async deleteAccount(playerId: string, _nowIso: string) {
    this.players.delete(playerId);
    for (const [k, v] of this.identities) if (v.playerId === playerId) this.identities.delete(k);
    for (const [k, v] of this.refreshSessions) if (v.playerId === playerId) this.refreshSessions.delete(k);
    for (const [k, v] of this.syncEvents) if (v.playerId === playerId) this.syncEvents.delete(k);
    for (const [k, v] of this.gameRecords) if (v.playerId === playerId) this.gameRecords.delete(k);
    for (const [k, v] of this.ledgerEntries) if (v.playerId === playerId) this.ledgerEntries.delete(k);
    for (const [k, v] of this.rewardSessions) if (v.playerId === playerId) this.rewardSessions.delete(k);
    for (const [k, v] of this.hintCredits) if (v.playerId === playerId) this.hintCredits.delete(k);
    for (const [k, v] of this.hintUsage) if (v.playerId === playerId) this.hintUsage.delete(k);
  }

  async getSyncCursor(playerId: string) {
    return this.syncCursors.get(playerId) ?? 0;
  }

  async ingestSyncEvent(params: {
    event: SyncEventInput;
    nowIso: string;
    gameRecord?: Omit<GameRecord, 'createdAt'>;
    ledgerEntry?: Omit<ProgressionLedgerEntry, 'createdAt'>;
    freeHintDate?: string;
    freeHintGameId?: string;
  }) {
    const existing = this.syncEvents.get(params.event.eventId);
    if (existing) {
      if (existing.playerId !== params.event.playerId) {
        return { status: 'rejected' as const, rejectionCode: 'OWNERSHIP_CONFLICT', seq: 0 };
      }
      return { status: 'duplicate' as const, seq: existing.seq };
    }

    const seq = ++this.syncSeq;
    this.syncEvents.set(params.event.eventId, {
      ...params.event,
      seq,
      receivedAt: params.nowIso,
      processingStatus: 'accepted',
      rejectionCode: null,
    });

    if (params.gameRecord && !this.gameRecords.has(params.gameRecord.id)) {
      this.gameRecords.set(params.gameRecord.id, {
        ...params.gameRecord,
        createdAt: params.nowIso,
      });
    }

    if (params.ledgerEntry) {
      const l = params.ledgerEntry;
      const isDupAch =
        l.entryType === 'achievement_unlocked' &&
        Array.from(this.ledgerEntries.values()).some(
          (e) => e.playerId === l.playerId && e.entryType === 'achievement_unlocked' && e.referenceId === l.referenceId,
        );
      if (!isDupAch && !this.ledgerEntries.has(l.id)) {
        this.ledgerEntries.set(l.id, { ...l, createdAt: params.nowIso });
      }
    }

    if (params.freeHintDate && params.freeHintGameId) {
      const key = `${params.event.playerId}:${params.freeHintDate}`;
      if (!this.dailyEntitlements.get(key)) {
        this.dailyEntitlements.set(key, params.nowIso);
        this.hintUsage.set(params.event.eventId, {
          id: crypto.randomUUID(),
          playerId: params.event.playerId,
          eventId: params.event.eventId,
          gameId: params.freeHintGameId,
          source: 'daily_free',
          entitlementDate: params.freeHintDate,
          hintCreditId: null,
          usedAt: params.nowIso,
        });
      }
    }

    const cur = this.syncCursors.get(params.event.playerId) ?? 0;
    if (seq > cur) this.syncCursors.set(params.event.playerId, seq);

    return { status: 'accepted' as const, seq };
  }

  async listSyncChanges(playerId: string, afterSeq: number, limit: number) {
    const events = Array.from(this.syncEvents.values())
      .filter((e) => e.playerId === playerId && e.seq > afterSeq)
      .sort((a, b) => a.seq - b.seq)
      .slice(0, limit);
    return {
      events,
      nextSeq: events.length > 0 ? events[events.length - 1]!.seq : afterSeq,
    };
  }

  async listGameRecords(playerId: string, limit: number, offset: number) {
    return Array.from(this.gameRecords.values())
      .filter((g) => g.playerId === playerId)
      .sort((a, b) => Date.parse(b.endedAt) - Date.parse(a.endedAt))
      .slice(offset, offset + limit);
  }

  async listAllGameRecords(playerId: string) {
    return Array.from(this.gameRecords.values())
      .filter((g) => g.playerId === playerId)
      .sort((a, b) => Date.parse(a.endedAt) - Date.parse(b.endedAt));
  }

  async listLedgerEntries(playerId: string) {
    return Array.from(this.ledgerEntries.values())
      .filter((l) => l.playerId === playerId)
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  }

  async isDailyFreeHintAvailable(playerId: string, entitlementDate: string) {
    return !this.dailyEntitlements.get(`${playerId}:${entitlementDate}`);
  }

  async claimDailyFreeHint(params: {
    playerId: string;
    entitlementDate: string;
    usageEventId: string;
    gameId: string;
    nowIso: string;
  }) {
    if (this.hintUsage.has(params.usageEventId)) {
      return { outcome: 'duplicate_event' as const };
    }
    const key = `${params.playerId}:${params.entitlementDate}`;
    if (this.dailyEntitlements.get(key)) {
      return { outcome: 'already_claimed' as const };
    }
    this.dailyEntitlements.set(key, params.nowIso);
    this.hintUsage.set(params.usageEventId, {
      id: crypto.randomUUID(),
      playerId: params.playerId,
      eventId: params.usageEventId,
      gameId: params.gameId,
      source: 'daily_free',
      entitlementDate: params.entitlementDate,
      hintCreditId: null,
      usedAt: params.nowIso,
    });
    return { outcome: 'claimed' as const };
  }

  async createAdRewardSession(params: {
    id: string;
    playerId: string;
    nonceHash: string;
    adUnitId: string;
    platform: 'ios' | 'android';
    expiresAt: string;
    nowIso: string;
  }) {
    const rec: AdRewardSessionRecord = {
      id: params.id,
      playerId: params.playerId,
      nonceHash: params.nonceHash,
      adProvider: 'admob',
      adUnitId: params.adUnitId,
      platform: params.platform,
      status: 'pending',
      createdAt: params.nowIso,
      expiresAt: params.expiresAt,
      verifiedAt: null,
      providerTransactionId: null,
      providerPayloadHash: null,
      rejectionReason: null,
    };
    this.rewardSessions.set(rec.id, rec);
    return rec;
  }

  async getAdRewardSessionForPlayer(sessionId: string, playerId: string) {
    const session = this.rewardSessions.get(sessionId);
    if (!session || session.playerId !== playerId) return null;
    const credit = Array.from(this.hintCredits.values()).find((c) => c.rewardSessionId === sessionId) ?? null;
    return { session, credit };
  }

  async findAdRewardSessionByNonceHash(nonceHash: string) {
    return Array.from(this.rewardSessions.values()).find((s) => s.nonceHash === nonceHash) ?? null;
  }

  async verifyAdRewardAndGrantCredit(params: {
    nonceHash: string;
    providerTransactionId: string;
    providerPayloadHash: string;
    expectedAdUnitId: string | null;
    nowIso: string;
  }) {
    const dupTx = Array.from(this.rewardSessions.values()).find(
      (s) => s.providerTransactionId === params.providerTransactionId,
    );
    if (dupTx) {
      const credit = Array.from(this.hintCredits.values()).find((c) => c.rewardSessionId === dupTx.id);
      return { outcome: 'duplicate_transaction' as const, credit };
    }

    const session = await this.findAdRewardSessionByNonceHash(params.nonceHash);
    if (!session) return { outcome: 'session_not_found' as const };
    if (session.status === 'verified') {
      const credit = Array.from(this.hintCredits.values()).find((c) => c.rewardSessionId === session.id);
      return { outcome: 'duplicate_transaction' as const, credit };
    }
    if (session.status === 'rejected') return { outcome: 'already_rejected' as const };
    if (session.status === 'expired' || Date.parse(session.expiresAt) <= Date.parse(params.nowIso)) {
      session.status = 'expired';
      return { outcome: 'session_expired' as const };
    }
    if (params.expectedAdUnitId && session.adUnitId !== params.expectedAdUnitId) {
      session.status = 'rejected';
      session.rejectionReason = 'ad_unit_mismatch';
      return { outcome: 'ad_unit_mismatch' as const };
    }

    session.status = 'verified';
    session.verifiedAt = params.nowIso;
    session.providerTransactionId = params.providerTransactionId;
    session.providerPayloadHash = params.providerPayloadHash;

    const credit: HintCreditRecord = {
      id: crypto.randomUUID(),
      playerId: session.playerId,
      source: 'rewarded_ad',
      rewardSessionId: session.id,
      grantedAt: params.nowIso,
      consumedAt: null,
      consumedByEventId: null,
    };
    this.hintCredits.set(credit.id, credit);

    return { outcome: 'verified' as const, credit };
  }

  async markAdRewardSessionRejected(nonceHash: string, reason: string) {
    const session = await this.findAdRewardSessionByNonceHash(nonceHash);
    if (session && session.status === 'pending') {
      session.status = 'rejected';
      session.rejectionReason = reason;
    }
  }

  async consumeHintCredit(params: {
    playerId: string;
    creditId: string;
    usageEventId: string;
    gameId: string;
    nowIso: string;
  }) {
    const credit = this.hintCredits.get(params.creditId);
    if (!credit || credit.playerId !== params.playerId) {
      return { outcome: 'not_found' as const };
    }
    if (credit.consumedByEventId === params.usageEventId) {
      return { outcome: 'duplicate_event' as const };
    }
    if (credit.consumedAt !== null) {
      return { outcome: 'already_consumed' as const };
    }
    credit.consumedAt = params.nowIso;
    credit.consumedByEventId = params.usageEventId;
    this.hintUsage.set(params.usageEventId, {
      id: crypto.randomUUID(),
      playerId: params.playerId,
      eventId: params.usageEventId,
      gameId: params.gameId,
      source: 'rewarded',
      entitlementDate: null,
      hintCreditId: credit.id,
      usedAt: params.nowIso,
    });
    return { outcome: 'consumed' as const };
  }

  async listAvailableHintCredits(playerId: string) {
    return Array.from(this.hintCredits.values()).filter((c) => c.playerId === playerId && c.consumedAt === null);
  }

  async countAvailableHintCredits(playerId: string) {
    return Array.from(this.hintCredits.values()).filter(
      (c) => c.playerId === playerId && c.consumedAt === null,
    ).length;
  }
}
