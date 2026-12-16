import { eq } from 'drizzle-orm';
import type { DbExecutor } from '../db/index.js';
import { sysConfigs } from '../db/schema/index.js';

export function getConfig(db: DbExecutor, key: string, fallback: string): string {
  const row = db.select().from(sysConfigs).where(eq(sysConfigs.key, key)).get();
  return row?.value ?? fallback;
}

export function getConfigInt(db: DbExecutor, key: string, fallback: number): number {
  const value = Number(getConfig(db, key, String(fallback)));
  return Number.isFinite(value) ? value : fallback;
}
