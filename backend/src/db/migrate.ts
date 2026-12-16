import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { config } from '../config.js';
import { createDatabase, MIGRATIONS_FOLDER } from './index.js';

const { db, sqlite } = createDatabase(config.dbPath);
migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
sqlite.close();
console.log(`迁移完成：${config.dbPath}`);
