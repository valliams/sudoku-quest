import { SQLITE_MIGRATIONS } from '../migrations/schema';

export type SqlParam = string | number | null | Uint8Array;

export interface SqlRunResult {
  changes: number;
  lastInsertRowId?: number;
}

export interface SqlExecutor {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, params?: readonly SqlParam[]): Promise<SqlRunResult>;
  getFirstAsync<T>(sql: string, params?: readonly SqlParam[]): Promise<T | null>;
  getAllAsync<T>(sql: string, params?: readonly SqlParam[]): Promise<T[]>;
}

export interface SqlDatabase extends SqlExecutor {
  withTransactionAsync<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T>;
}

export async function runMigrations(db: SqlDatabase, nowIso: string = new Date().toISOString()): Promise<void> {
  await db.execAsync('PRAGMA foreign_keys = ON;');
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  for (const migration of SQLITE_MIGRATIONS) {
    const existing = await db.getFirstAsync<{ version: number }>(
      'SELECT version FROM schema_migrations WHERE version = ?',
      [migration.version],
    );
    if (existing) continue;

    await db.withTransactionAsync(async (tx) => {
      await tx.execAsync(migration.sql);
      await tx.runAsync(
        'INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
        [migration.version, migration.name, nowIso],
      );
    });
  }
}

function wrapNativeExecutor(target: {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, ...params: never[]): Promise<{ changes: number; lastInsertRowId: number }>;
  getFirstAsync<T>(sql: string, ...params: never[]): Promise<T | null>;
  getAllAsync<T>(sql: string, ...params: never[]): Promise<T[]>;
}): SqlExecutor {
  return {
    async execAsync(sql: string) {
      await target.execAsync(sql);
    },
    async runAsync(sql: string, params: readonly SqlParam[] = []) {
      const res = await target.runAsync(sql, ...(params as never[]));
      return { changes: res.changes, lastInsertRowId: res.lastInsertRowId };
    },
    async getFirstAsync<T>(sql: string, params: readonly SqlParam[] = []) {
      return (await target.getFirstAsync<T>(sql, ...(params as never[]))) ?? null;
    },
    async getAllAsync<T>(sql: string, params: readonly SqlParam[] = []) {
      return await target.getAllAsync<T>(sql, ...(params as never[]));
    },
  };
}

/**
 * Runs database work strictly one at a time, in call order. An exclusive transaction uses its
 * own connection, so an overlapping write on the main one would fail with "database is locked".
 */
export function serializeDatabase(db: SqlDatabase): SqlDatabase {
  let tail: Promise<unknown> = Promise.resolve();
  const run = <T>(work: () => Promise<T>): Promise<T> => {
    const result = tail.then(work);
    tail = result.catch(() => undefined);
    return result;
  };
  return {
    execAsync: (sql) => run(() => db.execAsync(sql)),
    runAsync: (sql, params) => run(() => db.runAsync(sql, params)),
    getFirstAsync: <T>(sql: string, params?: readonly SqlParam[]) =>
      run(() => db.getFirstAsync<T>(sql, params)),
    getAllAsync: <T>(sql: string, params?: readonly SqlParam[]) =>
      run(() => db.getAllAsync<T>(sql, params)),
    withTransactionAsync: (fn) => run(() => db.withTransactionAsync(fn)),
  };
}

/**
 * Opens the on-device SQLite database via `expo-sqlite` (dynamically imported so
 * pure Node unit tests never attempt to load native modules).
 */
export async function openExpoDatabase(dbName = 'sudoku_quest.db'): Promise<SqlDatabase> {
  const SQLite = await import('expo-sqlite');
  const nativeDb = await SQLite.openDatabaseAsync(dbName);
  const baseExecutor = wrapNativeExecutor(nativeDb);

  const adapter: SqlDatabase = {
    ...baseExecutor,
    async withTransactionAsync<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
      let result!: T;
      await nativeDb.withExclusiveTransactionAsync(async (txn) => {
        result = await fn(wrapNativeExecutor(txn));
      });
      return result;
    },
  };

  await adapter.execAsync('PRAGMA journal_mode = WAL;');
  await runMigrations(adapter);
  return serializeDatabase(adapter);
}
