import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import type pg from 'pg';

const MIGRATIONS = new URL('../../src/database/migrations/', import.meta.url);

/**
 * Real PostgreSQL inside the test process, with the migrations applied, behind the `pg.Pool`
 * interface. It has a single connection, so transactions wait for each other.
 */
export async function createEmbeddedPool(): Promise<pg.Pool> {
  const db = await PGlite.create();
  for (const file of fs.readdirSync(MIGRATIONS).sort()) {
    await db.exec(fs.readFileSync(new URL(file, MIGRATIONS), 'utf8'));
  }

  let tail: Promise<void> = Promise.resolve();
  const acquire = async (): Promise<() => void> => {
    const previous = tail;
    let release!: () => void;
    tail = new Promise((resolve) => (release = resolve));
    await previous;
    return release;
  };
  const query = async (sql: string, params: unknown[] = []) => {
    const res = await db.query(sql, params);
    return { rows: res.rows, rowCount: res.affectedRows || res.rows.length };
  };

  return {
    on: () => undefined,
    end: () => db.close(),
    query: async (sql: string, params?: unknown[]) => {
      const release = await acquire();
      try {
        return await query(sql, params);
      } finally {
        release();
      }
    },
    connect: async () => ({ query, release: await acquire() }),
  } as unknown as pg.Pool;
}
