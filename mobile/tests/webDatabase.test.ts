import { expect, it, vi } from 'vitest';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { openExpoDatabase } from '../src/data/sqlite/database';

vi.stubEnv('EXPO_OS', 'web');

// Behaves like expo-sqlite in a browser: one connection and no exclusive transactions.
vi.mock('expo-sqlite', () => ({
  openDatabaseAsync: async () => {
    const db = new DatabaseSync(':memory:');
    const native = {
      execAsync: async (sql: string) => db.exec(sql),
      runAsync: async (sql: string, ...params: SQLInputValue[]) => {
        const res = db.prepare(sql).run(...params);
        return { changes: Number(res.changes), lastInsertRowId: Number(res.lastInsertRowid) };
      },
      getFirstAsync: async (sql: string, ...params: SQLInputValue[]) => db.prepare(sql).get(...params) ?? null,
      getAllAsync: async (sql: string, ...params: SQLInputValue[]) => db.prepare(sql).all(...params),
      withTransactionAsync: async (task: () => Promise<void>) => {
        db.exec('BEGIN');
        try {
          await task();
          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
      },
      withExclusiveTransactionAsync: async () => {
        throw new Error('withExclusiveTransactionAsync is not supported on web');
      },
    };
    return native;
  },
}));

const insert = "INSERT INTO sync_metadata (key, value, updated_at) VALUES (?, 'v', 'now')";

it('opens, migrates and runs transactions in a browser', async () => {
  const db = await openExpoDatabase();
  const count = async () => (await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM sync_metadata'))?.n;

  const result = await db.withTransactionAsync(async (tx) => {
    await tx.runAsync(insert, ['a']);
    return 'done';
  });
  expect(result).toBe('done');
  expect(await count()).toBe(1);

  // A write issued during a failing transaction must not be rolled back with it.
  const failing = db.withTransactionAsync(async (tx) => {
    await tx.runAsync(insert, ['b']);
    throw new Error('boom');
  });
  const outside = db.runAsync(insert, ['c']);
  await expect(failing).rejects.toThrow('boom');
  await outside;
  expect((await db.getAllAsync<{ key: string }>('SELECT key FROM sync_metadata ORDER BY key')).map((r) => r.key)).toEqual(['a', 'c']);
});
