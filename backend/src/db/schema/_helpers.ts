import { sql } from 'drizzle-orm';
import { integer } from 'drizzle-orm/sqlite-core';

/** 当前时间（UTC 毫秒）的数据库默认值 */
export const nowMs = sql`(unixepoch() * 1000)`;

/**
 * created_at / updated_at 列。
 * 必须是工厂函数：每个表都要拿到全新的列构建器。
 */
export const timestamps = () => ({
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().default(nowMs),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .default(nowMs)
    .$onUpdate(() => new Date()),
});

export const createdAtOnly = () => ({
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().default(nowMs),
});
