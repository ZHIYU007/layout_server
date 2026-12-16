import { mkdirSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema/index.js';

export type Db = BetterSQLite3Database<typeof schema>;

/** 只需要读写数据的调用方：数据库实例或事务对象都适用 */
export type DbExecutor = Pick<Db, 'select' | 'insert' | 'update' | 'delete'>;

export interface DatabaseHandle {
  db: Db;
  sqlite: Database.Database;
}

/** 迁移文件目录：src/db 与 dist/db 的上一级都是 backend */
export const MIGRATIONS_FOLDER = path.resolve(import.meta.dirname, '../../drizzle');

export function createDatabase(dbPath: string): DatabaseHandle {
  if (dbPath !== ':memory:') {
    mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const sqlite = new Database(dbPath);
  // WAL：读不阻塞写，适合局域网多人使用
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');
  const db = drizzle(sqlite, { schema });
  return { db, sqlite };
}
