import crypto from 'node:crypto';
import express, { Router, type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import type { AppConfig } from './config/env.js';
import type { DataStore } from './database/store.js';
import type { IdentityTokenVerifier } from './providers/auth/identityVerifier.js';
import {
  type AdmobKeyProvider,
  parseAdmobSsvRawQuery,
  validateAdmobSsvBusinessRules,
  verifyAdmobSsvSignature,
} from './providers/admob/ssvVerifier.js';
import { attachRequestId, errorHandler, requireAuth, signAccessToken } from './middleware/authAndErrors.js';
import { buildEntitlementWindow, type Clock, systemClock, utcDateString } from './shared/clock/clock.js';
import { Errors } from './shared/errors/appError.js';
import { decodeCursor, encodeCursor, generateOpaqueToken, sha256Hex } from './shared/idempotency/crypto.js';
import type { LeaderboardStore } from './modules/leaderboard/leaderboardStore.js';
import { VoucherCipher } from './modules/leaderboard/vouchers.js';
import { createLeaderboardRouter } from './modules/leaderboard/routes.js';
import { createLogger, type Logger } from './shared/logging/logger.js';
import { deriveServerStatistics, deterministicUuidFromKey, getDailyChallengeDescriptor } from './modules/domainHelpers.js';

export interface AppDependencies {
  config: AppConfig;
  store: DataStore;
  identityVerifier: IdentityTokenVerifier;
  admobKeyProvider: AdmobKeyProvider;
  /** Without it the leaderboard endpoints do not exist. */
  leaderboard?: LeaderboardStore;
  clock?: Clock;
  logger?: Logger;
}

const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<void>) =>
  (req: Request, res: Response, next: NextFunction) => {
    void fn(req, res, next).catch(next);
  };

const authExchangeSchema = z.object({
  identityToken: z.string().min(10).max(8192),
  nonce: z.string().min(1).max(512).optional(),
  guestId: z.string().uuid().optional(),
  guestLinkProof: z.string().min(1).max(1024).optional(),
  deviceLabel: z.string().max(120).optional(),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(16).max(512),
});

const syncEventSchema = z.object({
  eventId: z.string().uuid(),
  eventType: z.enum(['game_completed', 'xp_earned', 'achievement_unlocked', 'free_hint_used', 'reward_hint_used', 'profile_updated']),
  schemaVersion: z.number().int().min(1).max(10).default(1),
  clientCreatedAt: z.string().datetime(),
  payload: z.record(z.string(), z.unknown()),
});

const syncBatchSchema = z.object({
  events: z.array(syncEventSchema).max(100),
  cursor: z.string().optional(),
});

const gameCompletedPayloadSchema = z.object({
  gameId: z.string().uuid(),
  puzzleId: z.string().min(1).max(128),
  difficulty: z.enum(['easy', 'medium', 'hard', 'expert', 'master']),
  outcome: z.enum(['completed', 'failed', 'abandoned']),
  durationSeconds: z.number().int().min(0).max(604800),
  mistakes: z.number().int().min(0).max(3),
  hintsUsed: z.number().int().min(0).max(100),
  isDailyChallenge: z.boolean().optional().default(false),
  startedAt: z.string().datetime().optional(),
  endedAt: z.string().datetime().optional(),
});

const xpEarnedPayloadSchema = z.object({
  gameId: z.string().uuid().optional(),
  amount: z.number().int().min(1).max(1000),
  difficulty: z.enum(['easy', 'medium', 'hard', 'expert', 'master']).optional(),
});

const achievementPayloadSchema = z.object({
  achievementId: z.string().min(1).max(100),
});

const freeHintClaimSchema = z.object({
  entitlementDate: z.iso.date(),
  usageEventId: z.string().uuid(),
  gameId: z.string().uuid(),
});

const freeHintUsedPayloadSchema = z.object({
  entitlementDate: z.iso.date(),
  gameId: z.string().uuid(),
});

const rewardHintUsedPayloadSchema = z.object({
  creditId: z.string().uuid(),
  gameId: z.string().uuid(),
});

const createRewardSessionSchema = z.object({
  adUnitId: z.string().min(1).max(200),
  platform: z.enum(['ios', 'android']),
});

const consumeCreditSchema = z.object({
  usageEventId: z.string().uuid(),
  gameId: z.string().uuid(),
});

const guestLinkSchema = z.object({
  guestId: z.string().uuid(),
  proofOfPossession: z.string().min(8).max(1024),
  events: z.array(syncEventSchema).max(100).default([]),
});

export function createApp(deps: AppDependencies) {
  const { config, store, identityVerifier, admobKeyProvider, leaderboard } = deps;
  const clock = deps.clock ?? systemClock;
  const logger = deps.logger ?? createLogger(config.logLevel);

  const app = express();
  app.set('trust proxy', config.trustProxy);
  app.use(attachRequestId);
  app.use(helmet());
  app.use(
    cors({
      origin: config.corsOrigins.length > 0 ? config.corsOrigins : false,
      credentials: false,
    }),
  );
  app.use(express.json({ limit: '512kb' }));

  const generalLimiter = rateLimit({
    windowMs: config.rateLimits.windowMs,
    max: config.rateLimits.general,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => config.nodeEnv === 'test',
  });
  const authLimiter = rateLimit({
    windowMs: config.rateLimits.windowMs,
    max: config.rateLimits.auth,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => config.nodeEnv === 'test',
  });
  const rewardLimiter = rateLimit({
    windowMs: config.rateLimits.windowMs,
    max: config.rateLimits.rewardSessions,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => config.nodeEnv === 'test',
  });
  const syncLimiter = rateLimit({
    windowMs: config.rateLimits.windowMs,
    max: config.rateLimits.sync,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => config.nodeEnv === 'test',
  });

  app.use(generalLimiter);

  // Health checks
  app.get('/health/live', (_req, res) => {
    res.json({ status: 'ok', serverTime: clock.now().toISOString() });
  });

  app.get(
    '/health/ready',
    asyncHandler(async (_req, res) => {
      await store.ping();
      res.json({ status: 'ready', serverTime: clock.now().toISOString() });
    }),
  );

  const auth = requireAuth(config.jwt);
  const api = Router();

  // ---- Auth & Optional Account Linking ----
  api.post(
    '/auth/:provider/exchange',
    authLimiter,
    asyncHandler(async (req, res) => {
      const provider = req.params['provider'];
      if (provider !== 'google' && provider !== 'apple') {
        throw Errors.badRequest('UNSUPPORTED_PROVIDER', 'Provider must be google or apple.');
      }

      const body = authExchangeSchema.safeParse(req.body);
      if (!body.success) {
        throw Errors.badRequest('VALIDATION_ERROR', 'Invalid auth exchange payload.', { issues: body.error.issues });
      }

      const verified = await identityVerifier.verify(provider, body.data.identityToken, body.data.nonce);
      const now = clock.now();
      const nowIso = now.toISOString();

      const { player, created } = await store.findOrCreatePlayerByIdentity({
        provider: verified.provider,
        providerSubject: verified.subject,
        email: verified.email,
        displayName: verified.displayName,
        nowIso,
      });

      const refreshToken = generateOpaqueToken(32);
      const refreshExpiresAt = new Date(now.getTime() + config.jwt.refreshTtlDays * 86_400_000).toISOString();

      await store.createRefreshSession({
        playerId: player.id,
        refreshTokenHash: sha256Hex(refreshToken),
        deviceLabel: body.data.deviceLabel ?? null,
        expiresAt: refreshExpiresAt,
        nowIso,
      });

      const accessToken = await signAccessToken(player.id, config.jwt);

      res.status(created ? 201 : 200).json({
        player: {
          id: player.id,
          accountLinked: true,
          displayName: typeof player.profileJson['displayName'] === 'string' ? player.profileJson['displayName'] : null,
        },
        accessToken,
        refreshToken,
        expiresIn: config.jwt.accessTtlSeconds,
        guestMergeRecommended: Boolean(body.data.guestId),
      });
    }),
  );

  api.post(
    '/auth/refresh',
    authLimiter,
    asyncHandler(async (req, res) => {
      const body = refreshSchema.safeParse(req.body);
      if (!body.success) {
        throw Errors.badRequest('VALIDATION_ERROR', 'Missing refreshToken.');
      }

      const now = clock.now();
      const nowIso = now.toISOString();
      const oldHash = sha256Hex(body.data.refreshToken);
      const newRefreshToken = generateOpaqueToken(32);
      const newExpiresAt = new Date(now.getTime() + config.jwt.refreshTtlDays * 86_400_000).toISOString();

      const rotated = await store.rotateRefreshSession({
        oldTokenHash: oldHash,
        newTokenHash: sha256Hex(newRefreshToken),
        newExpiresAt,
        nowIso,
      });

      if (!rotated) {
        throw Errors.unauthorized('Refresh token is invalid, expired, or has already been rotated.');
      }

      const accessToken = await signAccessToken(rotated.playerId, config.jwt);
      res.json({
        accessToken,
        refreshToken: newRefreshToken,
        expiresIn: config.jwt.accessTtlSeconds,
      });
    }),
  );

  api.post(
    '/auth/logout',
    authLimiter,
    asyncHandler(async (req, res) => {
      const body = refreshSchema.safeParse(req.body);
      if (body.success) {
        await store.revokeRefreshSession(sha256Hex(body.data.refreshToken), clock.now().toISOString());
      }
      res.json({ loggedOut: true });
    }),
  );

  api.get(
    '/me',
    auth,
    asyncHandler(async (req, res) => {
      const player = await store.getPlayerById(req.playerId!);
      if (!player) throw Errors.notFound('Player not found.');
      const identities = await store.getPlayerIdentities(player.id);
      res.json({
        player: {
          id: player.id,
          accountLinked: identities.length > 0,
          providers: identities.map((i) => i.provider),
          displayName: typeof player.profileJson['displayName'] === 'string' ? player.profileJson['displayName'] : null,
          timezone: player.timezone,
          createdAt: player.createdAt,
        },
      });
    }),
  );

  api.delete(
    '/me',
    auth,
    authLimiter,
    asyncHandler(async (req, res) => {
      const playerId = req.playerId!;
      const nowIso = clock.now().toISOString();
      await store.revokeAllPlayerSessions(playerId, nowIso);
      await store.deleteAccount(playerId, nowIso);
      res.json({ deleted: true, serverTime: nowIso });
    }),
  );

  // ---- Guest Link / Merge ----
  api.post(
    '/me/guest-link',
    auth,
    authLimiter,
    asyncHandler(async (req, res) => {
      const body = guestLinkSchema.safeParse(req.body);
      if (!body.success) {
        throw Errors.badRequest('VALIDATION_ERROR', 'Invalid guest-link payload.', { issues: body.error.issues });
      }
      const playerId = req.playerId!;
      const nowIso = clock.now().toISOString();

      let accepted = 0;
      let duplicates = 0;
      let rejected = 0;

      for (const evt of body.data.events) {
        const outcome = await processSingleSyncEvent(store, playerId, evt, nowIso);
        if (outcome.status === 'accepted') accepted++;
        else if (outcome.status === 'duplicate') duplicates++;
        else rejected++;
      }

      const cursor = await store.getSyncCursor(playerId);
      res.json({
        linked: true,
        guestId: body.data.guestId,
        mergeSummary: { accepted, duplicates, rejected },
        nextCursor: encodeCursor(cursor),
        serverTime: nowIso,
      });
    }),
  );

  // ---- Sync ----
  api.get(
    '/me/sync',
    auth,
    asyncHandler(async (req, res) => {
      const cursor = await store.getSyncCursor(req.playerId!);
      res.json({
        cursor: encodeCursor(cursor),
        supportedSchemaVersion: 1,
        serverTime: clock.now().toISOString(),
      });
    }),
  );

  api.post(
    '/sync/events',
    auth,
    syncLimiter,
    asyncHandler(async (req, res) => {
      const body = syncBatchSchema.safeParse(req.body);
      if (!body.success) {
        throw Errors.badRequest('VALIDATION_ERROR', 'Invalid sync batch.', { issues: body.error.issues });
      }
      const playerId = req.playerId!;
      const nowIso = clock.now().toISOString();

      const results: Array<{ eventId: string; status: 'accepted' | 'duplicate' | 'rejected'; reason?: string }> = [];
      for (const evt of body.data.events) {
        const outcome = await processSingleSyncEvent(store, playerId, evt, nowIso);
        results.push({
          eventId: evt.eventId,
          status: outcome.status,
          ...(outcome.rejectionCode ? { reason: outcome.rejectionCode } : {}),
        });
      }

      const gameAccepted = results.some(
        (r, i) => r.status === 'accepted' && body.data.events[i]!.eventType === 'game_completed',
      );
      if (leaderboard && gameAccepted) {
        // Someone who plays without opening the leaderboard still gets ranked. Never fails the sync.
        await leaderboard.ensurePlaced(playerId, clock.now()).catch((err: unknown) => {
          logger.warn({ errMessage: err instanceof Error ? err.message : String(err) }, 'Leaderboard placement failed');
        });
      }

      const cursor = await store.getSyncCursor(playerId);
      res.json({
        results,
        nextCursor: encodeCursor(cursor),
        serverTime: nowIso,
      });
    }),
  );

  api.get(
    '/sync/changes',
    auth,
    syncLimiter,
    asyncHandler(async (req, res) => {
      const afterSeq = decodeCursor(typeof req.query['cursor'] === 'string' ? req.query['cursor'] : undefined);
      const { events, nextSeq } = await store.listSyncChanges(req.playerId!, afterSeq, 100);
      res.json({
        changes: events.map((e) => ({
          eventId: e.eventId,
          eventType: e.eventType,
          schemaVersion: e.schemaVersion,
          clientCreatedAt: e.clientCreatedAt,
          payload: e.payload,
        })),
        nextCursor: encodeCursor(nextSeq),
        serverTime: clock.now().toISOString(),
      });
    }),
  );

  // ---- Daily Free Hint ----
  api.get(
    '/hints/entitlement',
    auth,
    asyncHandler(async (req, res) => {
      const now = clock.now();
      const window = buildEntitlementWindow(now);
      const freeHintAvailable = await store.isDailyFreeHintAvailable(req.playerId!, window.entitlementDate);
      const credits = await store.listAvailableHintCredits(req.playerId!);
      res.json({
        ...window,
        freeHintAvailable,
        availableCredits: credits.length,
        credits: credits.map(({ id, grantedAt }) => ({ id, grantedAt })),
      });
    }),
  );

  api.post(
    '/hints/free/claim',
    auth,
    syncLimiter,
    asyncHandler(async (req, res) => {
      const body = freeHintClaimSchema.safeParse(req.body);
      if (!body.success) {
        throw Errors.badRequest('VALIDATION_ERROR', 'Invalid free hint claim payload.', { issues: body.error.issues });
      }
      const now = clock.now();
      const serverDate = utcDateString(now);

      if (body.data.entitlementDate !== serverDate) {
        throw Errors.conflict('ENTITLEMENT_DATE_MISMATCH', 'Supplied entitlementDate does not match current server UTC day.', {
          serverDate,
        });
      }

      const result = await store.claimDailyFreeHint({
        playerId: req.playerId!,
        entitlementDate: serverDate,
        usageEventId: body.data.usageEventId,
        gameId: body.data.gameId,
        nowIso: now.toISOString(),
      });

      if (result.outcome === 'already_claimed') {
        throw Errors.conflict('HINT_ALREADY_CLAIMED', 'The daily free hint has already been used.', {
          entitlementDate: serverDate,
          nextResetAt: buildEntitlementWindow(now).nextResetAt,
        });
      }

      res.json({
        claimed: true,
        duplicate: result.outcome === 'duplicate_event',
        entitlementDate: serverDate,
        usageEventId: body.data.usageEventId,
      });
    }),
  );

  // ---- Rewarded Ads & SSV ----
  api.post(
    '/ads/reward-sessions',
    auth,
    rewardLimiter,
    asyncHandler(async (req, res) => {
      const body = createRewardSessionSchema.safeParse(req.body);
      if (!body.success) {
        throw Errors.badRequest('VALIDATION_ERROR', 'Invalid reward session payload.', { issues: body.error.issues });
      }
      if (
        config.admob.allowedAdUnitIds.length > 0 &&
        !config.admob.allowedAdUnitIds.includes(body.data.adUnitId)
      ) {
        throw Errors.badRequest('DISALLOWED_AD_UNIT', 'The specified adUnitId is not allowed.');
      }

      const now = clock.now();
      const rewardSessionId = crypto.randomUUID();
      const customData = generateOpaqueToken(24);
      const expiresAt = new Date(now.getTime() + config.admob.rewardSessionTtlSeconds * 1000).toISOString();

      await store.createAdRewardSession({
        id: rewardSessionId,
        playerId: req.playerId!,
        nonceHash: sha256Hex(customData),
        adUnitId: body.data.adUnitId,
        platform: body.data.platform,
        expiresAt,
        nowIso: now.toISOString(),
      });

      res.status(201).json({
        rewardSessionId,
        customData,
        expiresAt,
        status: 'pending',
      });
    }),
  );

  api.get(
    '/ads/reward-sessions/:id',
    auth,
    asyncHandler(async (req, res) => {
      const sessionId = req.params['id'];
      if (!sessionId || !z.string().uuid().safeParse(sessionId).success) {
        throw Errors.badRequest('INVALID_SESSION_ID', 'Reward session ID must be a valid UUID.');
      }
      const found = await store.getAdRewardSessionForPlayer(sessionId, req.playerId!);
      if (!found) {
        throw Errors.notFound('Reward session not found.');
      }
      const { session, credit } = found;
      const hintAvailable =
        session.status === 'verified' && credit !== null && credit.consumedAt === null;

      res.json({
        rewardSessionId: session.id,
        status: session.status,
        hintAvailable,
        creditId: credit?.id ?? null,
        grantedAt: credit?.grantedAt ?? null,
        ...(session.status === 'pending' ? { retryAfterSeconds: 3 } : {}),
      });
    }),
  );

  /**
   * Public Google AdMob SSV callback.
   * Cryptographically verifies ECDSA SHA-256 signature using Google's rotating public keys.
   * NEVER logs raw query strings or secrets.
   */
  api.get(
    '/ads/admob/ssv',
    asyncHandler(async (req, res) => {
      const qIdx = req.originalUrl.indexOf('?');
      const rawQuery = qIdx >= 0 ? req.originalUrl.slice(qIdx + 1) : '';

      const parsed = parseAdmobSsvRawQuery(rawQuery);
      if ('error' in parsed) {
        logger.warn({ requestId: req.requestId, reason: parsed.error }, 'Rejected malformed AdMob SSV callback');
        res.status(400).json({ verified: false, reason: parsed.error });
        return;
      }

      const sigCheck = await verifyAdmobSsvSignature(parsed, admobKeyProvider);
      if (!sigCheck.valid) {
        logger.warn(
          { requestId: req.requestId, keyId: parsed.keyId, reason: sigCheck.reason },
          'Rejected AdMob SSV with invalid signature',
        );
        res.status(403).json({ verified: false, reason: sigCheck.reason });
        return;
      }

      const now = clock.now();
      const nowIso = now.toISOString();
      const ruleCheck = validateAdmobSsvBusinessRules(parsed, config.admob, now.getTime());
      const nonceHash = sha256Hex(parsed.customData);

      if (!ruleCheck.valid) {
        await store.markAdRewardSessionRejected(nonceHash, ruleCheck.reason ?? 'rule_violation', nowIso);
        logger.warn(
          { requestId: req.requestId, reason: ruleCheck.reason },
          'Rejected AdMob SSV due to business rule check',
        );
        res.status(400).json({ verified: false, reason: ruleCheck.reason });
        return;
      }

      const result = await store.verifyAdRewardAndGrantCredit({
        nonceHash,
        providerTransactionId: parsed.transactionId,
        providerPayloadHash: sha256Hex(parsed.signedContent),
        expectedAdUnitId: parsed.adUnit,
        nowIso,
      });

      if (result.outcome === 'verified' || result.outcome === 'duplicate_transaction') {
        logger.info(
          { requestId: req.requestId, outcome: result.outcome },
          'Processed AdMob SSV callback',
        );
        res.status(200).json({ verified: true, outcome: result.outcome });
        return;
      }

      logger.warn({ requestId: req.requestId, outcome: result.outcome }, 'AdMob SSV did not grant credit');
      res.status(result.outcome === 'session_not_found' ? 404 : 400).json({
        verified: false,
        reason: result.outcome,
      });
    }),
  );

  api.post(
    '/hints/credits/:creditId/consume',
    auth,
    syncLimiter,
    asyncHandler(async (req, res) => {
      const creditId = req.params['creditId'];
      if (!creditId || !z.string().uuid().safeParse(creditId).success) {
        throw Errors.badRequest('INVALID_CREDIT_ID', 'Credit ID must be a valid UUID.');
      }
      const body = consumeCreditSchema.safeParse(req.body);
      if (!body.success) {
        throw Errors.badRequest('VALIDATION_ERROR', 'Invalid credit consume payload.', { issues: body.error.issues });
      }

      const result = await store.consumeHintCredit({
        playerId: req.playerId!,
        creditId,
        usageEventId: body.data.usageEventId,
        gameId: body.data.gameId,
        nowIso: clock.now().toISOString(),
      });

      if (result.outcome === 'not_found') {
        throw Errors.notFound('Hint credit not found.');
      }
      if (result.outcome === 'already_consumed') {
        throw Errors.conflict('CREDIT_ALREADY_CONSUMED', 'This hint credit has already been used.');
      }

      res.json({
        consumed: true,
        duplicate: result.outcome === 'duplicate_event',
        creditId,
        usageEventId: body.data.usageEventId,
      });
    }),
  );

  // ---- Statistics, Achievements, History ----
  api.get(
    '/me/statistics',
    auth,
    asyncHandler(async (req, res) => {
      const [games, ledger] = await Promise.all([
        store.listAllGameRecords(req.playerId!),
        store.listLedgerEntries(req.playerId!),
      ]);
      res.json({
        statistics: deriveServerStatistics(games, ledger),
        serverTime: clock.now().toISOString(),
      });
    }),
  );

  api.get(
    '/me/achievements',
    auth,
    asyncHandler(async (req, res) => {
      const ledger = await store.listLedgerEntries(req.playerId!);
      const unlocked = ledger
        .filter((l) => l.entryType === 'achievement_unlocked' && l.referenceId)
        .map((l) => ({
          id: l.referenceId!,
          unlockedAt: l.createdAt,
        }));
      res.json({ achievements: unlocked });
    }),
  );

  api.get(
    '/me/history',
    auth,
    asyncHandler(async (req, res) => {
      const offset = decodeCursor(typeof req.query['cursor'] === 'string' ? req.query['cursor'] : undefined);
      const limit = 25;
      const games = await store.listGameRecords(req.playerId!, limit, offset);
      res.json({
        games,
        nextCursor: games.length === limit ? encodeCursor(offset + limit) : null,
      });
    }),
  );

  if (leaderboard) {
    const voucherCipher = config.voucherKey ? new VoucherCipher(config.voucherKey) : null;
    api.use(createLeaderboardRouter({ leaderboard, clock, auth, limiter: syncLimiter, voucherCipher }));
  }

  // ---- Daily Challenge Metadata (public) ----
  api.get('/challenges/daily', (_req, res) => {
    const today = utcDateString(clock.now());
    res.json(getDailyChallengeDescriptor(today));
  });

  app.use('/api/v1', api);
  app.use((_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Endpoint not found.' } });
  });
  app.use(errorHandler(logger));

  return app;
}

async function processSingleSyncEvent(
  store: DataStore,
  playerId: string,
  evt: z.infer<typeof syncEventSchema>,
  nowIso: string,
): Promise<{ status: 'accepted' | 'duplicate' | 'rejected'; rejectionCode?: string }> {
  if (evt.eventType === 'game_completed') {
    const parsed = gameCompletedPayloadSchema.safeParse(evt.payload);
    if (!parsed.success) {
      return { status: 'rejected', rejectionCode: 'INVALID_GAME_PAYLOAD' };
    }
    const p = parsed.data;
    const res = await store.ingestSyncEvent({
      event: {
        eventId: evt.eventId,
        playerId,
        eventType: evt.eventType,
        schemaVersion: evt.schemaVersion,
        payload: p,
        clientCreatedAt: evt.clientCreatedAt,
      },
      nowIso,
      gameRecord: {
        id: p.gameId,
        playerId,
        sourceEventId: evt.eventId,
        puzzleId: p.puzzleId,
        difficulty: p.difficulty,
        outcome: p.outcome,
        durationSeconds: p.durationSeconds,
        mistakes: p.mistakes,
        hintsUsed: p.hintsUsed,
        isDailyChallenge: p.isDailyChallenge,
        startedAt: p.startedAt ?? evt.clientCreatedAt,
        endedAt: p.endedAt ?? evt.clientCreatedAt,
      },
    });
    return { status: res.status, rejectionCode: res.rejectionCode };
  }

  if (evt.eventType === 'xp_earned') {
    const parsed = xpEarnedPayloadSchema.safeParse(evt.payload);
    if (!parsed.success) {
      return { status: 'rejected', rejectionCode: 'INVALID_XP_PAYLOAD' };
    }
    const res = await store.ingestSyncEvent({
      event: {
        eventId: evt.eventId,
        playerId,
        eventType: evt.eventType,
        schemaVersion: evt.schemaVersion,
        payload: parsed.data,
        clientCreatedAt: evt.clientCreatedAt,
      },
      nowIso,
      ledgerEntry: {
        id: deterministicUuidFromKey(`xp:${evt.eventId}`),
        playerId,
        sourceEventId: evt.eventId,
        entryType: 'xp_earned',
        referenceId: parsed.data.gameId ?? null,
        amount: parsed.data.amount,
        metadata: { difficulty: parsed.data.difficulty ?? null },
      },
    });
    return { status: res.status, rejectionCode: res.rejectionCode };
  }

  if (evt.eventType === 'achievement_unlocked') {
    const parsed = achievementPayloadSchema.safeParse(evt.payload);
    if (!parsed.success) {
      return { status: 'rejected', rejectionCode: 'INVALID_ACHIEVEMENT_PAYLOAD' };
    }
    const res = await store.ingestSyncEvent({
      event: {
        eventId: evt.eventId,
        playerId,
        eventType: evt.eventType,
        schemaVersion: evt.schemaVersion,
        payload: parsed.data,
        clientCreatedAt: evt.clientCreatedAt,
      },
      nowIso,
      ledgerEntry: {
        id: deterministicUuidFromKey(`ach:${playerId}:${parsed.data.achievementId}`),
        playerId,
        sourceEventId: evt.eventId,
        entryType: 'achievement_unlocked',
        referenceId: parsed.data.achievementId,
        amount: null,
        metadata: {},
      },
    });
    return { status: res.status, rejectionCode: res.rejectionCode };
  }

  if (evt.eventType === 'free_hint_used') {
    const parsed = freeHintUsedPayloadSchema.safeParse(evt.payload);
    if (!parsed.success) {
      return { status: 'rejected', rejectionCode: 'INVALID_FREE_HINT_PAYLOAD' };
    }
    const res = await store.ingestSyncEvent({
      event: {
        eventId: evt.eventId,
        playerId,
        eventType: evt.eventType,
        schemaVersion: evt.schemaVersion,
        payload: evt.payload,
        clientCreatedAt: evt.clientCreatedAt,
      },
      nowIso,
      freeHintDate: parsed.data.entitlementDate,
      freeHintGameId: parsed.data.gameId,
    });
    return { status: res.status, rejectionCode: res.rejectionCode };
  }

  if (evt.eventType === 'reward_hint_used') {
    const parsed = rewardHintUsedPayloadSchema.safeParse(evt.payload);
    if (!parsed.success) {
      return { status: 'rejected', rejectionCode: 'INVALID_REWARD_HINT_PAYLOAD' };
    }
    // The direct consume call is best effort, so the synced event must spend the credit too.
    // Safe to repeat: the credit remembers the event that consumed it.
    const consumed = await store.consumeHintCredit({
      playerId,
      creditId: parsed.data.creditId,
      usageEventId: evt.eventId,
      gameId: parsed.data.gameId,
      nowIso,
    });
    if (consumed.outcome === 'not_found' || consumed.outcome === 'already_consumed') {
      return { status: 'rejected', rejectionCode: 'CREDIT_NOT_AVAILABLE' };
    }
  }

  const res = await store.ingestSyncEvent({
    event: {
      eventId: evt.eventId,
      playerId,
      eventType: evt.eventType,
      schemaVersion: evt.schemaVersion,
      payload: evt.payload,
      clientCreatedAt: evt.clientCreatedAt,
    },
    nowIso,
  });
  return { status: res.status, rejectionCode: res.rejectionCode };
}
