/// <reference types="node" />
import { DatabaseSync } from 'node:sqlite';
import type { SqlDatabase, SqlExecutor, SqlParam } from '../../src/data/sqlite/database';

/** In-memory SQLite with the same interface the app uses on device. */
export function createNodeSqliteAdapter(): SqlDatabase {
  const native = new DatabaseSync(':memory:');
  const executor: SqlExecutor = {
    async execAsync(sql: string) {
      native.exec(sql);
    },
    async runAsync(sql: string, params: readonly SqlParam[] = []) {
      const stmt = native.prepare(sql);
      const res = stmt.run(...params);
      return { changes: Number(res.changes), lastInsertRowId: Number(res.lastInsertRowid) };
    },
    async getFirstAsync<T>(sql: string, params: readonly SqlParam[] = []) {
      const stmt = native.prepare(sql);
      const row = stmt.get(...params);
      return (row as T | undefined) ?? null;
    },
    async getAllAsync<T>(sql: string, params: readonly SqlParam[] = []) {
      const stmt = native.prepare(sql);
      return stmt.all(...params) as T[];
    },
  };
  return {
    ...executor,
    async withTransactionAsync<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
      native.exec('BEGIN IMMEDIATE');
      try {
        const result = await fn(executor);
        native.exec('COMMIT');
        return result;
      } catch (err) {
        native.exec('ROLLBACK');
        throw err;
      }
    },
  };
}
