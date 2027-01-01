import crypto from 'node:crypto';
import type pg from 'pg';
import {
  COUPON_HINTS,
  FINALIZE_DELAY_MS,
  GROUP_SIZE,
  MIN_PLAYERS_FOR_VOUCHER,
  WINNERS_PER_BOARD,
  generateNickname,
  monthOf,
  weekOf,
  type Period,
} from './rules.js';
import { districtName } from './districts.js';
import { kindsInStock, reserveVouchers, type RevealedVoucher, type VoucherCipher } from './vouchers.js';

export interface LeaderboardEntry {
  rank: number;
  nickname: string;
  trophies: number;
  isMe: boolean;
}

export interface Leaderboard {
  startsAt: string;
  endsAt: string;
  playerCount: number;
  /** The first 100, plus the player if ranked lower. */
  entries: LeaderboardEntry[];
}

export interface Coupon {
  id: string;
  kind: 'normal' | 'premium';
  periodType: Period['type'];
  periodStart: string;
  rank: number;
  hints: number;
  redeemed: boolean;
  /** Set when the coupon is worth a voucher instead of hints. */
  voucher: { brand: string; value: string; expiresOn: string | null; status: 'reviewing' | 'approved' } | null;
}

export interface LeaderboardOverview {
  joined: boolean;
  nickname: string | null;
  weekly: Leaderboard | null;
  region: { code: string; name: string } | null;
  monthly: Leaderboard | null;
  coupons: Coupon[];
  /** Whether winners can currently get vouchers, so that the app never promises an empty stock. */
  voucherPrizes: { weekly: boolean; monthly: boolean };
}

type Queryable = Pick<pg.PoolClient, 'query'>;

/** Any constant will do; it must differ from the one in migrate.ts. */
const GROUPING_LOCK = 727002;

const BOARDS = {
  weekly: { table: 'weekly_group_members', start: 'week_start', board: 'group_id' },
  monthly: { table: 'monthly_region_members', start: 'month_start', board: 'region_code' },
} as const;

/**
 * Ranked members of a period. Parameters: $1 first day, $2 start, $3 end.
 * On equal trophies, whoever reached them first is ahead.
 */
function rankedSql(type: Period['type']): string {
  const { table, start, board } = BOARDS[type];
  return `
    SELECT m.player_id, m.${board}::text AS board, p.nickname,
           COALESCE(s.trophies, 0)::int AS trophies,
           ROW_NUMBER() OVER (
             PARTITION BY m.${board}
             ORDER BY COALESCE(s.trophies, 0) DESC, s.reached_at ASC NULLS LAST, m.player_id
           )::int AS rank,
           COUNT(*) OVER (PARTITION BY m.${board})::int AS player_count,
           COUNT(s.trophies) OVER (PARTITION BY m.${board})::int AS active_count
    FROM ${table} m
    JOIN leaderboard_profiles p ON p.player_id = m.player_id AND p.left_at IS NULL
    LEFT JOIN LATERAL (
      SELECT SUM(g.trophies) AS trophies, MAX(g.ended_at) AS reached_at
      FROM game_records g
      WHERE g.player_id = m.player_id AND g.trophies > 0 AND g.ended_at >= $2 AND g.ended_at < $3
    ) s ON TRUE
    WHERE m.${start} = $1 AND m.${board} IS NOT NULL`;
}

export class LeaderboardStore {
  constructor(private readonly pool: pg.Pool) {}

  private async withTx<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const res = await fn(client);
      await client.query('COMMIT');
      return res;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined); // Keep the original error.
      throw err;
    } finally {
      client.release();
    }
  }

  /** Coming back within the same week returns the player to the same group: no picking an easier one. */
  async join(playerId: string, now: Date): Promise<void> {
    await this.pool.query(
      `INSERT INTO leaderboard_profiles (player_id, nickname, joined_at) VALUES ($1, $2, $3)
       ON CONFLICT (player_id) DO UPDATE SET left_at = NULL`,
      [playerId, generateNickname(), now.toISOString()],
    );
  }

  /** Hides the player from every board and forgets the region. Earned coupons are kept. */
  async leave(playerId: string, now: Date): Promise<void> {
    await this.withTx(async (client) => {
      await this.forgetRegion(client, playerId);
      await client.query(
        `UPDATE leaderboard_profiles SET left_at = $2 WHERE player_id = $1 AND left_at IS NULL`,
        [playerId, now.toISOString()],
      );
    });
  }

  async changeNickname(playerId: string): Promise<boolean> {
    const res = await this.pool.query(
      `UPDATE leaderboard_profiles SET nickname = $2 WHERE player_id = $1 AND left_at IS NULL`,
      [playerId, generateNickname()],
    );
    return (res.rowCount ?? 0) > 0;
  }

  /**
   * A player competes in one district per month: moving changes the board from the next month on,
   * and so does sharing again after stopping (`locked`).
   */
  async shareRegion(playerId: string, regionCode: string, now: Date): Promise<'shared' | 'locked' | 'not_joined'> {
    const locked = await this.pool.query(
      `SELECT 1 FROM monthly_region_members WHERE player_id = $1 AND month_start = $2 AND region_code IS NULL`,
      [playerId, monthOf(now).start],
    );
    if (locked.rows[0]) return 'locked';
    const res = await this.pool.query(
      `UPDATE leaderboard_profiles SET region_code = $2 WHERE player_id = $1 AND left_at IS NULL`,
      [playerId, regionCode],
    );
    return (res.rowCount ?? 0) > 0 ? 'shared' : 'not_joined';
  }

  async stopSharingRegion(playerId: string): Promise<void> {
    await this.withTx((client) => this.forgetRegion(client, playerId));
  }

  private async forgetRegion(client: Queryable, playerId: string): Promise<void> {
    await client.query(`UPDATE leaderboard_profiles SET region_code = NULL WHERE player_id = $1`, [playerId]);
    await client.query(`UPDATE monthly_region_members SET region_code = NULL WHERE player_id = $1`, [playerId]);
  }

  /** Puts a participating player on this week's and this month's boards. Does nothing for others. */
  async ensurePlaced(playerId: string, now: Date): Promise<void> {
    const week = weekOf(now);
    const month = monthOf(now);
    const res = await this.pool.query(
      `SELECT p.region_code,
              EXISTS (SELECT 1 FROM weekly_group_members WHERE week_start = $2 AND player_id = $1) AS in_week,
              EXISTS (SELECT 1 FROM monthly_region_members WHERE month_start = $3 AND player_id = $1) AS in_month
       FROM leaderboard_profiles p WHERE p.player_id = $1 AND p.left_at IS NULL`,
      [playerId, week.start, month.start],
    );
    const profile = res.rows[0];
    if (!profile) return;

    if (!profile['in_week']) await this.withTx((client) => this.assignGroup(client, playerId, week));

    if (!profile['in_month'] && profile['region_code']) {
      await this.withTx(async (client) => {
        await this.openPeriod(client, month);
        // Reads the region again: the player may have stopped sharing it just now.
        await client.query(
          `INSERT INTO monthly_region_members (month_start, player_id, region_code)
           SELECT $1::date, player_id, region_code FROM leaderboard_profiles
           WHERE player_id = $2 AND region_code IS NOT NULL FOR UPDATE
           ON CONFLICT DO NOTHING`,
          [month.start, playerId],
        );
      });
    }
  }

  /** Returns true for the first caller in a period. */
  private async openPeriod(client: Queryable, { type, start }: Period): Promise<boolean> {
    const res = await client.query(
      `INSERT INTO leaderboard_periods (period_type, period_start) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [type, start],
    );
    return (res.rowCount ?? 0) > 0;
  }

  private async assignGroup(client: Queryable, playerId: string, week: Period): Promise<void> {
    // One assignment at a time, so that a group can never exceed its size.
    await client.query('SELECT pg_advisory_xact_lock($1)', [GROUPING_LOCK]);
    if (await this.openPeriod(client, week)) await this.shuffleReturningPlayers(client, week);

    const joined = await client.query(
      `SELECT 1 FROM weekly_group_members WHERE week_start = $1 AND player_id = $2`,
      [week.start, playerId],
    );
    if (joined.rows[0]) return;

    const open = await client.query(
      `SELECT group_id FROM weekly_group_members WHERE week_start = $1
       GROUP BY group_id HAVING COUNT(*) < $2 ORDER BY random() LIMIT 1`,
      [week.start, GROUP_SIZE],
    );
    await client.query(
      `INSERT INTO weekly_group_members (week_start, player_id, group_id) VALUES ($1, $2, $3)`,
      [week.start, playerId, open.rows[0]?.['group_id'] ?? crypto.randomUUID()],
    );
  }

  /**
   * Opens a week by spreading everyone who earned trophies last week randomly over new groups.
   * Everyone else is added to a random group with space once they play or open the leaderboard.
   */
  private async shuffleReturningPlayers(client: Queryable, week: Period): Promise<void> {
    const last = weekOf(new Date(Date.parse(week.startsAt) - 1));
    const res = await client.query(
      `SELECT player_id FROM (${rankedSql('weekly')}) r WHERE trophies > 0 ORDER BY random()`,
      [last.start, last.startsAt, last.endsAt],
    );
    const players = res.rows.map((r) => String(r['player_id']));
    if (players.length === 0) return;
    const groups = Array.from({ length: Math.ceil(players.length / GROUP_SIZE) }, () => crypto.randomUUID());
    await client.query(
      `INSERT INTO weekly_group_members (week_start, player_id, group_id)
       SELECT $1::date, * FROM unnest($2::uuid[], $3::uuid[])`,
      [week.start, players, players.map((_, i) => groups[i % groups.length]!)],
    );
  }

  async getOverview(playerId: string, now: Date): Promise<LeaderboardOverview> {
    await this.ensurePlaced(playerId, now);
    const [profileRes, coupons, stock] = await Promise.all([
      this.pool.query(
        `SELECT p.nickname, m.region_code FROM leaderboard_profiles p
         LEFT JOIN monthly_region_members m ON m.player_id = p.player_id AND m.month_start = $2
         WHERE p.player_id = $1 AND p.left_at IS NULL`,
        [playerId, monthOf(now).start],
      ),
      this.listCoupons(playerId),
      kindsInStock(this.pool, now),
    ]);
    const voucherPrizes = { weekly: stock.has('normal'), monthly: stock.has('premium') };
    const profile = profileRes.rows[0];
    if (!profile) {
      return { joined: false, nickname: null, weekly: null, region: null, monthly: null, coupons, voucherPrizes };
    }

    const code = profile['region_code'] ? String(profile['region_code']) : null;
    const [weekly, monthly] = await Promise.all([
      this.getBoard(playerId, weekOf(now)),
      code ? this.getBoard(playerId, monthOf(now)) : null,
    ]);
    return {
      joined: true,
      nickname: String(profile['nickname']),
      weekly,
      region: code ? { code, name: districtName(code) } : null,
      monthly,
      coupons,
      voucherPrizes,
    };
  }

  private async getBoard(playerId: string, p: Period): Promise<Leaderboard> {
    const { table, start, board } = BOARDS[p.type];
    const res = await this.pool.query(
      `SELECT player_id, nickname, trophies, rank, player_count
       FROM (${rankedSql(p.type)}
         AND m.${board} = (SELECT ${board} FROM ${table} WHERE ${start} = $1 AND player_id = $4)
       ) r
       WHERE rank <= 100 OR player_id = $4 ORDER BY rank`,
      [p.start, p.startsAt, p.endsAt, playerId],
    );
    return {
      startsAt: p.startsAt,
      endsAt: p.endsAt,
      playerCount: Number(res.rows[0]?.['player_count'] ?? 0),
      entries: res.rows.map((r) => ({
        rank: Number(r['rank']),
        nickname: String(r['nickname']),
        trophies: Number(r['trophies']),
        isMe: String(r['player_id']) === playerId,
      })),
    };
  }

  private async listCoupons(playerId: string): Promise<Coupon[]> {
    const res = await this.pool.query(
      `SELECT c.id, c.kind, c.period_type, c.period_start::text AS period_start, c.rank, c.hints, c.redeemed_at,
              c.voucher_status, v.brand, v.value, v.expires_on::text AS expires_on
       FROM coupons c LEFT JOIN vouchers v ON v.coupon_id = c.id
       WHERE c.player_id = $1 AND c.voucher_status IS DISTINCT FROM 'rejected'
       ORDER BY (c.redeemed_at IS NULL) DESC, c.granted_at DESC, c.id LIMIT 20`,
      [playerId],
    );
    return res.rows.map((r) => ({
      id: String(r['id']),
      kind: r['kind'] as Coupon['kind'],
      periodType: r['period_type'] as Coupon['periodType'],
      periodStart: String(r['period_start']),
      rank: Number(r['rank']),
      hints: Number(r['hints']),
      redeemed: r['redeemed_at'] !== null,
      voucher: r['voucher_status']
        ? {
            brand: String(r['brand']),
            value: String(r['value']),
            expiresOn: (r['expires_on'] as string | null) ?? null,
            status: r['voucher_status'] as 'reviewing' | 'approved',
          }
        : null,
    }));
  }

  /** Turns a hint coupon into hint credits. Repeating the call grants nothing more. Null: no such coupon. */
  async redeemCoupon(playerId: string, couponId: string, now: Date): Promise<{ hints: number } | null> {
    return this.withTx(async (client) => {
      const res = await client.query(
        `SELECT hints, redeemed_at FROM coupons
         WHERE id = $1 AND player_id = $2 AND voucher_status IS NULL FOR UPDATE`,
        [couponId, playerId],
      );
      const coupon = res.rows[0];
      if (!coupon) return null;
      const hints = Number(coupon['hints']);
      if (coupon['redeemed_at'] === null) {
        await client.query(
          `INSERT INTO hint_credits (id, player_id, source, coupon_id, granted_at)
           SELECT id, $2::uuid, 'coupon', $3::uuid, $4::timestamptz FROM unnest($1::uuid[]) AS id`,
          [Array.from({ length: hints }, () => crypto.randomUUID()), playerId, couponId, now.toISOString()],
        );
        await client.query(`UPDATE coupons SET redeemed_at = $2 WHERE id = $1`, [couponId, now.toISOString()]);
      }
      return { hints };
    });
  }

  /** Shows an approved voucher to its winner, as often as they like. Null: none, or not approved yet. */
  async revealVoucher(
    playerId: string,
    couponId: string,
    cipher: VoucherCipher,
    now: Date,
  ): Promise<RevealedVoucher | null> {
    return this.withTx(async (client) => {
      const res = await client.query(
        `SELECT v.id, v.brand, v.value, v.secret, v.expires_on::text AS expires_on
         FROM coupons c JOIN vouchers v ON v.coupon_id = c.id
         WHERE c.id = $1 AND c.player_id = $2 AND c.voucher_status = 'approved' FOR UPDATE`,
        [couponId, playerId],
      );
      const row = res.rows[0];
      if (!row) return null;
      const { code, pin } = JSON.parse(cipher.decrypt(String(row['secret']))) as { code: string; pin: string | null };
      const at = now.toISOString();
      await client.query(`UPDATE vouchers SET revealed_at = COALESCE(revealed_at, $2) WHERE id = $1`, [row['id'], at]);
      await client.query(`UPDATE coupons SET redeemed_at = COALESCE(redeemed_at, $2) WHERE id = $1`, [couponId, at]);
      return {
        brand: String(row['brand']),
        value: String(row['value']),
        code,
        pin,
        expiresOn: (row['expires_on'] as string | null) ?? null,
      };
    });
  }

  /** Grants coupons for every period that has ended. Safe to run repeatedly and on several servers. */
  async finalizeEndedPeriods(now: Date): Promise<number> {
    const res = await this.pool.query(
      `SELECT period_type, period_start::text AS period_start FROM leaderboard_periods
       WHERE finalized_at IS NULL ORDER BY period_start`,
    );
    let finalized = 0;
    for (const row of res.rows) {
      const firstDay = new Date(`${String(row['period_start'])}T00:00:00Z`);
      const p = row['period_type'] === 'weekly' ? weekOf(firstDay) : monthOf(firstDay);
      if (now.getTime() < Date.parse(p.endsAt) + FINALIZE_DELAY_MS) continue;
      if (await this.withTx((client) => this.finalizePeriod(client, p, now))) finalized++;
    }
    return finalized;
  }

  private async finalizePeriod(client: Queryable, p: Period, now: Date): Promise<boolean> {
    const claimed = await client.query(
      `UPDATE leaderboard_periods SET finalized_at = $3
       WHERE period_type = $1 AND period_start = $2 AND finalized_at IS NULL`,
      [p.type, p.start, now.toISOString()],
    );
    if (claimed.rowCount === 0) return false;
    const kind = p.type === 'weekly' ? 'normal' : 'premium';
    const granted = await client.query(
      `INSERT INTO coupons (id, player_id, kind, period_type, period_start, rank, hints, granted_at, trophies)
       SELECT gen_random_uuid(), player_id, $4::text, $5::text, $1::date, rank, ($6::int[])[rank], $7::timestamptz, trophies
       FROM (${rankedSql(p.type)}) r
       WHERE rank <= $8 AND trophies > 0
       ON CONFLICT DO NOTHING
       RETURNING id, player_id`,
      [
        p.start,
        p.startsAt,
        p.endsAt,
        kind,
        p.type,
        [...COUPON_HINTS[p.type]],
        now.toISOString(),
        WINNERS_PER_BOARD,
      ],
    );
    const busy = await client.query(
      `SELECT player_id FROM (${rankedSql(p.type)}) r WHERE active_count >= $4`,
      [p.start, p.startsAt, p.endsAt, MIN_PLAYERS_FOR_VOUCHER],
    );
    const eligible = new Set(busy.rows.map((r) => String(r['player_id'])));
    const couponIds = granted.rows.filter((r) => eligible.has(String(r['player_id']))).map((r) => String(r['id']));
    await reserveVouchers(client, couponIds, kind, now);
    return true;
  }
}
