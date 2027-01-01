import crypto from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import pg from 'pg';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { PostgresStore } from '../src/database/postgresStore.js';
import { LeaderboardStore, type LeaderboardOverview } from '../src/modules/leaderboard/leaderboardStore.js';
import { districtName, findDistrict } from '../src/modules/leaderboard/districts.js';
import { VoucherAdmin, VoucherCipher, parseVoucherCsv } from '../src/modules/leaderboard/vouchers.js';
import { calculateTrophies, monthOf, weekOf } from '../src/modules/leaderboard/rules.js';
import { createEmbeddedPool } from './helpers/embeddedPostgres.js';
import { injectRequest } from './helpers/inProcessRequest.js';

const VOUCHER_KEY = 'ab'.repeat(32);
const config = loadConfig({
  VOUCHER_ENCRYPTION_KEY: VOUCHER_KEY,
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  JWT_ACCESS_SECRET: 'test-jwt-secret-key-at-least-32-chars-long',
});

describe('rules', () => {
  it('starts weeks on Monday and months on the 1st, in UTC', () => {
    expect(weekOf(new Date('2026-12-27T23:59:59Z'))).toMatchObject({ start: '2026-12-21', endsAt: '2026-12-28T00:00:00.000Z' });
    expect(weekOf(new Date('2026-12-28T00:00:00Z')).start).toBe('2026-12-28');
    expect(weekOf(new Date('2027-01-01T12:00:00Z')).start).toBe('2026-12-28');
    expect(monthOf(new Date('2026-12-31T23:59:59Z'))).toMatchObject({ start: '2026-12-01', endsAt: '2027-01-01T00:00:00.000Z' });
  });

  it('awards trophies only for believable wins', () => {
    const now = '2026-12-22T12:00:00Z';
    const win = {
      difficulty: 'hard', outcome: 'completed', durationSeconds: 300, mistakes: 0, hintsUsed: 0,
      isDailyChallenge: true, endedAt: now,
    } as const;
    expect(calculateTrophies(win, now)).toBe(55);
    expect(calculateTrophies({ ...win, mistakes: 1, hintsUsed: 1, isDailyChallenge: false }, now)).toBe(35);
    expect(calculateTrophies({ ...win, outcome: 'failed' }, now)).toBe(0);
    expect(calculateTrophies({ ...win, durationSeconds: 5 }, now)).toBe(0);
    expect(calculateTrophies({ ...win, endedAt: '2026-12-29T12:00:00Z' }, now)).toBe(0);
  });

  it('finds the district, telling apart equal names, and nothing outside the data', () => {
    expect(findDistrict(13.08, 80.27)).toEqual({ code: 'IN/Tamil Nadu/Chennai', name: 'Chennai, Tamil Nadu' });
    expect(findDistrict(31.33, 76.76)!.name).toBe('Bilaspur, Himachal Pradesh');
    expect(findDistrict(22.08, 82.14)!.name).toBe('Bilaspur, Chhattisgarh');
    expect(findDistrict(30.74, 76.78)!.name).toBe('Chandigarh');
    expect(findDistrict(6.93, 79.86)).toBeNull();
    expect(districtName('IN/Tamil Nadu/Salem')).toBe('Salem, Tamil Nadu');
  });

  it('reads voucher files strictly and never repeats a code in an error', () => {
    const header = 'kind,brand,value,code,pin,expires_on';
    expect(parseVoucherCsv(`${header}\r\nnormal,Google Play,₹100,AAAA-1,,2027-06-30\r\n`)).toEqual([
      { kind: 'normal', brand: 'Google Play', value: '₹100', code: 'AAAA-1', pin: null, expiresOn: '2027-06-30' },
    ]);
    expect(() => parseVoucherCsv('brand,code\nx,y')).toThrow(/first line/i);
    const bad = () => parseVoucherCsv(`${header}\ngold,X,1,SECRET1,,\nnormal,X,1,SECRET2,,30-06-2027`);
    expect(bad).toThrow(/Line 2[^]*Line 3/);
    expect(bad).not.toThrow(/SECRET/);
  });

  it('encrypts codes and notices tampering', () => {
    const cipher = new VoucherCipher(VOUCHER_KEY);
    const secret = cipher.encrypt('AAAA-1');
    expect(cipher.decrypt(secret)).toBe('AAAA-1');
    expect(secret).not.toBe(cipher.encrypt('AAAA-1'));
    expect(() => new VoucherCipher('cd'.repeat(32)).decrypt(secret)).toThrow();
  });
});

// Set TEST_DATABASE_URL to a migrated, disposable database to also run on a PostgreSQL server.
const databaseUrl = process.env['TEST_DATABASE_URL'];
const pools: [string, () => Promise<pg.Pool>][] = [['embedded PostgreSQL', createEmbeddedPool]];
if (databaseUrl) {
  pools.push([
    'PostgreSQL server',
    async () => {
      const pool = new pg.Pool({ connectionString: databaseUrl, max: 15 });
      await pool.query('TRUNCATE players, leaderboard_periods, weekly_group_members, vouchers CASCADE');
      return pool;
    },
  ]);
}

describe.each(pools)('leaderboards on %s', (_name, createPool) => {
  const TUESDAY = '2026-12-22T12:00:00Z';
  const FINAL = '2026-12-28T06:00:00Z';
  let pool: pg.Pool;
  let store: PostgresStore;
  let leaderboard: LeaderboardStore;
  let api: ReturnType<typeof injectRequest>;
  let now: Date;

  beforeEach(async () => {
    now = new Date(TUESDAY);
    pool = await createPool();
    store = new PostgresStore(pool);
    leaderboard = new LeaderboardStore(pool);
    api = injectRequest(
      createApp({
        config,
        store,
        leaderboard,
        clock: { now: () => now },
        identityVerifier: {
          verify: async (provider, token) => ({ provider, subject: token, email: null, displayName: 'Real Name' }),
        },
        admobKeyProvider: { getPublicKeyPem: async () => null },
      }),
    );
    return () => pool.end();
  });

  const createPlayer = async (join = true) => {
    const res = await api.post('/api/v1/auth/google/exchange', { identityToken: crypto.randomUUID() });
    const id = res.body['player'].id as string;
    const headers = { Authorization: `Bearer ${res.body['accessToken']}` };
    if (join) await leaderboard.join(id, now);
    const overview = async () => (await api.get('/api/v1/leaderboards', headers)).body as unknown as LeaderboardOverview;
    const win = async (difficulty = 'easy', puzzleId: string = crypto.randomUUID(), endedAt = now.toISOString()) => {
      const res = await api.post(
        '/api/v1/sync/events',
        {
          events: [
            {
              eventId: crypto.randomUUID(),
              eventType: 'game_completed',
              schemaVersion: 1,
              clientCreatedAt: endedAt,
              payload: {
                gameId: crypto.randomUUID(), puzzleId, difficulty, outcome: 'completed', durationSeconds: 120,
                mistakes: 1, hintsUsed: 1, startedAt: endedAt, endedAt,
              },
            },
          ],
        },
        headers,
      );
      expect(res.body['results'][0].status).toBe('accepted');
    };
    return { id, headers, overview, win };
  };

  const groupSizes = async (week: string) => {
    const res = await pool.query(
      'SELECT COUNT(*)::int AS n FROM weekly_group_members WHERE week_start = $1 GROUP BY group_id ORDER BY n DESC',
      [week],
    );
    return res.rows.map((r) => r['n'] as number);
  };

  const addPlayers = async (count: number, win: boolean) => {
    const ids = Array.from({ length: count }, () => crypto.randomUUID());
    await pool.query('INSERT INTO players (id) SELECT unnest($1::uuid[])', [ids]);
    for (const id of ids) {
      await leaderboard.join(id, now);
      await leaderboard.ensurePlaced(id, now);
      if (!win) continue;
      const eventId = crypto.randomUUID();
      const at = now.toISOString();
      await pool.query(
        `INSERT INTO sync_events (event_id, player_id, event_type, schema_version, payload, client_created_at, processing_status)
         VALUES ($1, $2, 'game_completed', 1, '{}', $3, 'accepted')`,
        [eventId, id, at],
      );
      await pool.query(
        `INSERT INTO game_records (id, player_id, source_event_id, puzzle_id, difficulty, outcome, duration_seconds,
           mistakes, hints_used, started_at, ended_at, trophies)
         VALUES ($1, $2, $1, 'p', 'easy', 'completed', 60, 0, 0, $3, $3, 10)`,
        [eventId, id, at],
      );
    }
    return ids;
  };

  it('is opt-in and shows generated nicknames, never account names or ids', async () => {
    const outsider = await createPlayer(false);
    await outsider.win();
    expect(await outsider.overview()).toMatchObject({ joined: false, weekly: null, monthly: null });

    const player = await createPlayer();
    await player.win('medium');
    const board = await player.overview();
    expect(board.weekly).toMatchObject({ playerCount: 1, entries: [{ rank: 1, trophies: 20, isMe: true }] });
    expect(board.nickname).toMatch(/^\w+ \w+ \d{3}$/);
    expect(JSON.stringify(board)).not.toContain('Real Name');
    expect(JSON.stringify(board)).not.toContain(player.id);

    const renamed = await api.post('/api/v1/leaderboards/nickname', {}, player.headers);
    expect(renamed.status).toBe(200);
    expect((await api.post('/api/v1/leaderboards/nickname', {}, outsider.headers)).status).toBe(409);
  });

  it('ranks by trophies; on a tie the first to get there leads; a puzzle counts once', async () => {
    const [a, b, c] = [await createPlayer(), await createPlayer(), await createPlayer()];
    await a.win('easy', 'daily-1');
    await a.win('easy', 'daily-1');
    now = new Date('2026-12-22T13:00:00Z');
    await b.win('easy');
    await c.win('master');
    const { entries } = (await a.overview()).weekly!;
    expect(entries.map((e) => [e.trophies, e.isMe])).toEqual([[80, false], [10, true], [10, false]]);
  });

  it('never puts more than 100 players in a group', async () => {
    await addPlayers(101, false);
    expect(await groupSizes('2026-12-21')).toEqual([100, 1]);
  });

  it('keeps groups within the limit when players arrive at the same time', async () => {
    await addPlayers(98, false);
    const players = await Promise.all(Array.from({ length: 8 }, () => createPlayer()));
    await Promise.all(players.flatMap((p) => [p.overview(), p.overview()]));
    const sizes = await groupSizes('2026-12-21');
    expect(sizes.reduce((x, y) => x + y)).toBe(106);
    expect(sizes[0]).toBe(100);
  });

  it('mixes last week\'s active players into new random groups', async () => {
    const active = await addPlayers(150, true);
    await addPlayers(10, false);
    now = new Date('2026-12-28T09:00:00Z');
    await leaderboard.ensurePlaced(active[0]!, now);
    expect(await groupSizes('2026-12-28')).toEqual([75, 75]);

    const groupsOf = async (week: string) => {
      const res = await pool.query('SELECT player_id, group_id FROM weekly_group_members WHERE week_start = $1', [week]);
      return new Map(res.rows.map((r) => [r['player_id'] as string, r['group_id'] as string]));
    };
    const before = await groupsOf('2026-12-21');
    const after = await groupsOf('2026-12-28');
    const exGroupmates = active.filter((id) => before.get(id) === before.get(active[0]!));
    expect(new Set(exGroupmates.map((id) => after.get(id))).size).toBe(2);
  });

  it('returns a player who left and rejoined to the same group', async () => {
    await addPlayers(100, false);
    const player = await createPlayer();
    const group = async () =>
      (await pool.query('SELECT group_id FROM weekly_group_members WHERE player_id = $1', [player.id])).rows;
    await player.overview();
    const before = await group();
    const left = await api.delete('/api/v1/leaderboards/membership', player.headers);
    expect(left.body['joined']).toBe(false);
    await api.post('/api/v1/leaderboards/membership', {}, player.headers);
    expect(await group()).toEqual(before);
  });

  it('rewards the top three once, after late offline results had time to arrive', async () => {
    const players = [await createPlayer(), await createPlayer(), await createPlayer(), await createPlayer(), await createPlayer()];
    for (const [i, difficulty] of ['easy', 'medium', 'hard', 'expert'].entries()) await players[i]!.win(difficulty);

    now = new Date('2026-12-28T05:00:00Z');
    expect(await leaderboard.finalizeEndedPeriods(now)).toBe(0);
    await players[0]!.win('master', 'played-offline', '2026-12-27T20:00:00Z');
    now = new Date(FINAL);
    expect(await Promise.all([1, 2].map(() => leaderboard.finalizeEndedPeriods(now)))).toContain(1);
    expect(await leaderboard.finalizeEndedPeriods(now)).toBe(0);

    const coupons = await Promise.all(players.map(async (p) => (await p.overview()).coupons));
    expect(coupons.map((c) => c.map(({ kind, rank, hints }) => [kind, rank, hints]))).toEqual([
      [['normal', 1, 3]], [], [['normal', 3, 1]], [['normal', 2, 2]], [],
    ]);
  });

  it('gives no coupon to a group in which nobody won a game', async () => {
    const player = await createPlayer();
    await player.overview();
    now = new Date(FINAL);
    await leaderboard.finalizeEndedPeriods(now);
    expect((await player.overview()).coupons).toEqual([]);
  });

  it('turns a coupon into hints exactly once, and only for its owner', async () => {
    const [winner, other] = [await createPlayer(), await createPlayer()];
    await winner.win();
    now = new Date(FINAL);
    await leaderboard.finalizeEndedPeriods(now);
    const coupon = (await winner.overview()).coupons[0]!;
    const redeem = (headers: Record<string, string>) => api.post(`/api/v1/coupons/${coupon.id}/redeem`, {}, headers);

    expect((await redeem(other.headers)).status).toBe(404);
    const results = await Promise.all([redeem(winner.headers), redeem(winner.headers)]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(results[0]!.body['coupons'][0].redeemed).toBe(true);

    const { credits } = (await api.get('/api/v1/hints/entitlement', winner.headers)).body as { credits: { id: string }[] };
    expect(credits).toHaveLength(3);
    const use = await api.post(
      `/api/v1/hints/credits/${credits[0]!.id}/consume`,
      { usageEventId: crypto.randomUUID(), gameId: crypto.randomUUID() },
      winner.headers,
    );
    expect(use.status).toBe(200);
    expect((await api.get('/api/v1/hints/entitlement', winner.headers)).body['availableCredits']).toBe(2);
    expect((await api.delete('/api/v1/me', winner.headers)).status).toBe(200);
  });

  const CHENNAI = { latitude: 13.08, longitude: 80.27 };
  const SALEM = { latitude: 11.66, longitude: 78.15 };

  it('ranks by district only for players who share it, and pays premium coupons', async () => {
    const [ana, ben, cho] = [await createPlayer(), await createPlayer(), await createPlayer()];
    const share = (p: typeof ana, position: object) => api.put('/api/v1/leaderboards/region', position, p.headers);
    expect((await share(ana, CHENNAI)).body['region'].name).toBe('Chennai, Tamil Nadu');
    await share(ben, CHENNAI);
    await share(cho, SALEM);
    expect((await share(cho, { latitude: 48.85, longitude: 2.35 })).body['error'].code).toBe('REGION_NOT_SUPPORTED');
    expect((await share(cho, { latitude: 999, longitude: 0 })).status).toBe(400);
    await ana.win('easy');
    await ben.win('hard');
    await cho.win('master');
    const stranger = await createPlayer();
    await stranger.win();
    expect((await stranger.overview()).monthly).toBeNull();
    expect((await ana.overview()).monthly!.entries.map((e) => [e.trophies, e.isMe])).toEqual([[35, false], [10, true]]);

    // Stopping deletes the district, and hopping to an emptier one has to wait for the next month.
    await api.delete('/api/v1/leaderboards/region', ben.headers);
    expect((await ben.overview()).monthly).toBeNull();
    const stored = await pool.query(
      `SELECT p.region_code AS a, m.region_code AS b FROM leaderboard_profiles p
       JOIN monthly_region_members m USING (player_id) WHERE player_id = $1`,
      [ben.id],
    );
    expect(stored.rows).toEqual([{ a: null, b: null }]);
    expect((await share(ben, SALEM)).body['error'].code).toBe('REGION_LOCKED');

    now = new Date('2027-01-01T06:00:00Z');
    await leaderboard.finalizeEndedPeriods(now);
    const monthly = async (p: typeof ana) => (await p.overview()).coupons.filter((c) => c.periodType === 'monthly');
    expect(await monthly(ana)).toMatchObject([{ kind: 'premium', rank: 1, hints: 10, periodStart: '2026-12-01', voucher: null }]);
    expect(await monthly(ben)).toEqual([]);
    expect(await monthly(cho)).toMatchObject([{ kind: 'premium', rank: 1 }]);
    expect((await share(ben, SALEM)).body['region'].name).toBe('Salem, Tamil Nadu');
  });

  const stockUp = (rows: string[]) =>
    new VoucherAdmin(pool).import(
      parseVoucherCsv(['kind,brand,value,code,pin,expires_on', ...rows].join('\n')),
      new VoucherCipher(VOUCHER_KEY),
    );

  it('gives scarce vouchers to the best winners, and shows the code only after approval', async () => {
    const rows = ['normal,Google Play,₹500,CODE-A,,', 'normal,Google Play,₹100,CODE-B,1234,2027-06-30', 'normal,Google Play,₹100,OLD,,2026-12-30'];
    expect(await stockUp(rows)).toBe(3);
    expect(await stockUp(rows)).toBe(0);
    const raw = await pool.query('SELECT * FROM vouchers');
    expect(JSON.stringify(raw.rows)).not.toContain('CODE-A');

    await addPlayers(8, true);
    const [first, second, third] = [await createPlayer(), await createPlayer(), await createPlayer()];
    await first.win('master');
    await second.win('expert');
    await third.win('hard');
    expect((await first.overview()).voucherPrizes).toEqual({ weekly: true, monthly: false });
    now = new Date(FINAL);
    await leaderboard.finalizeEndedPeriods(now);

    const coupon = async (p: typeof first) => (await p.overview()).coupons[0]!;
    const a = await coupon(first);
    expect(a.voucher).toEqual({ brand: 'Google Play', value: '₹500', expiresOn: null, status: 'reviewing' });
    const b = await coupon(second);
    expect(b.voucher!.value).toBe('₹100');
    expect((await coupon(third)).voucher).toBeNull(); // The last code expires too soon.
    expect((await first.overview()).voucherPrizes.weekly).toBe(false);

    const reveal = (id: string, p: typeof first) => api.post(`/api/v1/coupons/${id}/voucher`, {}, p.headers);
    expect((await reveal(a.id, first)).status).toBe(404);
    expect((await api.post(`/api/v1/coupons/${a.id}/redeem`, {}, first.headers)).status).toBe(404);

    const admin = new VoucherAdmin(pool);
    const pending = await admin.pending();
    expect(pending).toMatchObject([
      { id: a.id, rank: 1, trophies: 80, wins: 1, fastest_seconds: 120, voucher: 'Google Play ₹500' },
      { id: b.id, rank: 2 },
    ]);
    expect(await admin.approve(a.id)).toBe(true);
    expect((await reveal(a.id, second)).status).toBe(404);
    const shown = await reveal(a.id, first);
    expect(shown.body).toEqual({ brand: 'Google Play', value: '₹500', code: 'CODE-A', pin: null, expiresOn: null });
    expect(shown.headers['cache-control']).toBe('no-store');
    expect((await reveal(a.id, first)).body['code']).toBe('CODE-A');
    expect((await coupon(first)).redeemed).toBe(true);

    expect(await admin.reject(b.id)).toBe(true);
    expect(await admin.reject(a.id)).toBe(false);
    expect((await second.overview()).coupons).toEqual([]);
    expect(await admin.stock(now)).toEqual([{ kind: 'normal', brand: 'Google Play', value: '₹100', available: 1 }]);

    // A code that was seen stays out of the stock even when the winner's account is deleted.
    expect((await api.delete('/api/v1/me', first.headers)).status).toBe(200);
    expect(await admin.stock(now)).toHaveLength(1);
  });

  it('pays hints instead of vouchers on a nearly empty board', async () => {
    await stockUp(['normal,Google Play,₹500,CODE-A,,']);
    const player = await createPlayer();
    await player.win();
    now = new Date(FINAL);
    await leaderboard.finalizeEndedPeriods(now);
    expect((await player.overview()).coupons).toMatchObject([{ hints: 3, voucher: null }]);
  });
});
