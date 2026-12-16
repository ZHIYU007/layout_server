import { sql } from 'drizzle-orm';
import type { DbExecutor } from '../db/index.js';
import { sequences } from '../db/schema/index.js';

/** 按 key 原子递增，返回新的流水号。可以在事务里调用。 */
export function nextSequence(db: DbExecutor, key: string): number {
  const row = db
    .insert(sequences)
    .values({ seqKey: key, currentValue: 1 })
    .onConflictDoUpdate({
      target: sequences.seqKey,
      set: { currentValue: sql`${sequences.currentValue} + 1` },
    })
    .returning({ value: sequences.currentValue })
    .get();
  return row.value;
}

export function formatCode(prefix: string, value: number, width: number): string {
  return `${prefix}${String(value).padStart(width, '0')}`;
}
