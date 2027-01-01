import crypto from 'node:crypto';
import type pg from 'pg';

type Queryable = Pick<pg.PoolClient, 'query'>;

/** A winner needs time to use the voucher after winning and being approved. */
const MIN_DAYS_LEFT = 14;
const IN_STOCK = `coupon_id IS NULL AND revealed_at IS NULL
  AND (expires_on IS NULL OR expires_on >= ($1::timestamptz AT TIME ZONE 'UTC')::date + ${MIN_DAYS_LEFT})`;

export interface VoucherInput {
  kind: 'normal' | 'premium';
  brand: string;
  value: string;
  code: string;
  pin: string | null;
  expiresOn: string | null;
}

export interface RevealedVoucher {
  brand: string;
  value: string;
  code: string;
  pin: string | null;
  expiresOn: string | null;
}

/** Encrypts codes at rest, so that a leaked database backup is not a pile of gift cards. */
export class VoucherCipher {
  private readonly key: Buffer;

  constructor(hexKey: string) {
    this.key = Buffer.from(hexKey, 'hex');
  }

  encrypt(text: string): string {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
  }

  decrypt(secret: string): string {
    const raw = Buffer.from(secret, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  }

  hash(text: string): string {
    return crypto.createHmac('sha256', this.key).update(text).digest('hex');
  }
}

const HEADER = 'kind,brand,value,code,pin,expires_on';

/** Reports every bad line at once and imports nothing in that case. Never prints a code. */
export function parseVoucherCsv(text: string): VoucherInput[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines[0]?.trim() !== HEADER) throw new Error(`The first line must be: ${HEADER}`);
  const errors: string[] = [];
  const vouchers: VoucherInput[] = [];
  lines.slice(1).forEach((line, i) => {
    if (line.trim() === '') return;
    const fields = line.split(',').map((f) => f.trim());
    const [kind, brand, value, code, pin, expiresOn] = fields;
    const at = `Line ${i + 2}`;
    if (fields.length !== 6 || line.includes('"')) errors.push(`${at}: expected 6 values without quotes or extra commas`);
    else if (kind !== 'normal' && kind !== 'premium') errors.push(`${at}: kind must be normal or premium`);
    else if (!brand || !value || !code) errors.push(`${at}: brand, value and code are required`);
    else if (expiresOn && (!/^\d{4}-\d{2}-\d{2}$/.test(expiresOn) || Number.isNaN(Date.parse(expiresOn))))
      errors.push(`${at}: expires_on must be YYYY-MM-DD or empty`);
    else vouchers.push({ kind, brand, value, code, pin: pin || null, expiresOn: expiresOn || null });
  });
  if (errors.length > 0) throw new Error(errors.join('\n'));
  return vouchers;
}

/** Which kinds of coupon can currently be worth a voucher. */
export async function kindsInStock(db: Queryable, now: Date): Promise<Set<string>> {
  const res = await db.query(`SELECT DISTINCT kind FROM vouchers WHERE ${IN_STOCK}`, [now.toISOString()]);
  return new Set(res.rows.map((r) => String(r['kind'])));
}

/**
 * Reserves vouchers for the given new coupons: most trophies first, vouchers in import order.
 * Nothing here is random. Coupons left over when the stock runs out stay worth hints.
 */
export async function reserveVouchers(db: Queryable, couponIds: string[], kind: string, now: Date): Promise<void> {
  if (couponIds.length === 0) return;
  await db.query(
    `WITH stock AS (
       SELECT id, ROW_NUMBER() OVER (ORDER BY id) AS n FROM vouchers WHERE kind = $2 AND ${IN_STOCK}
     ), winners AS (
       SELECT id, ROW_NUMBER() OVER (ORDER BY trophies DESC, rank, player_id) AS n
       FROM coupons WHERE id = ANY($3::uuid[])
     ), reserved AS (
       UPDATE vouchers v SET coupon_id = w.id FROM stock s JOIN winners w USING (n) WHERE v.id = s.id
       RETURNING v.coupon_id
     )
     UPDATE coupons SET voucher_status = 'reviewing' WHERE id IN (SELECT coupon_id FROM reserved)`,
    [now.toISOString(), kind, couponIds],
  );
}

/** Operator actions, used by `npm run vouchers`. */
export class VoucherAdmin {
  constructor(private readonly pool: pg.Pool) {}

  /** Returns how many were new. Importing a file twice adds nothing. */
  async import(vouchers: readonly VoucherInput[], cipher: VoucherCipher): Promise<number> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      let added = 0;
      for (const v of vouchers) {
        const res = await client.query(
          `INSERT INTO vouchers (kind, brand, value, secret, code_hash, expires_on)
           VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
          [
            v.kind,
            v.brand,
            v.value,
            cipher.encrypt(JSON.stringify({ code: v.code, pin: v.pin })),
            cipher.hash(`${v.brand.toLowerCase()}|${v.code}`),
            v.expiresOn,
          ],
        );
        added += res.rowCount ?? 0;
      }
      await client.query('COMMIT');
      return added;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async stock(now: Date) {
    const res = await this.pool.query(
      `SELECT kind, brand, value, COUNT(*)::int AS available FROM vouchers WHERE ${IN_STOCK}
       GROUP BY kind, brand, value ORDER BY kind, brand, value`,
      [now.toISOString()],
    );
    return res.rows as { kind: string; brand: string; value: string; available: number }[];
  }

  /** Winners waiting for a decision, with the numbers that make cheating stand out. */
  async pending() {
    const res = await this.pool.query(
      `SELECT c.id, p.nickname, c.period_type, c.period_start::text AS period_start, c.rank, c.trophies,
              v.brand || ' ' || v.value AS voucher,
              g.wins, g.fastest_seconds, g.average_seconds, g.play_hours, pl.created_at::date::text AS account_since
       FROM coupons c
       JOIN vouchers v ON v.coupon_id = c.id
       JOIN players pl ON pl.id = c.player_id
       LEFT JOIN leaderboard_profiles p ON p.player_id = c.player_id
       LEFT JOIN LATERAL (
         SELECT COUNT(*)::int AS wins, MIN(duration_seconds) AS fastest_seconds,
                ROUND(AVG(duration_seconds))::int AS average_seconds,
                ROUND(SUM(duration_seconds) / 3600.0, 1)::float AS play_hours
         FROM game_records
         WHERE player_id = c.player_id AND trophies > 0
           AND ended_at >= c.period_start::timestamp AT TIME ZONE 'UTC'
           AND ended_at < (c.period_start + CASE c.period_type WHEN 'weekly' THEN INTERVAL '7 days' ELSE INTERVAL '1 month' END)
                          AT TIME ZONE 'UTC'
       ) g ON TRUE
       WHERE c.voucher_status = 'reviewing'
       ORDER BY c.granted_at, c.trophies DESC, c.id`,
    );
    return res.rows as Record<string, unknown>[];
  }

  async approve(couponId: string): Promise<boolean> {
    const res = await this.pool.query(
      `UPDATE coupons SET voucher_status = 'approved' WHERE id = $1 AND voucher_status = 'reviewing'`,
      [couponId],
    );
    return (res.rowCount ?? 0) > 0;
  }

  /** Withdraws the coupon and puts its voucher back in stock. */
  async reject(couponId: string): Promise<boolean> {
    const res = await this.pool.query(
      `WITH rejected AS (
         UPDATE coupons SET voucher_status = 'rejected' WHERE id = $1 AND voucher_status = 'reviewing' RETURNING id
       )
       UPDATE vouchers SET coupon_id = NULL WHERE coupon_id IN (SELECT id FROM rejected)`,
      [couponId],
    );
    return (res.rowCount ?? 0) > 0;
  }
}
