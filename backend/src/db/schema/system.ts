import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { createdAtOnly, nowMs } from './_helpers.js';
import { users } from './iam.js';

/** 操作审计：谁在什么时候从哪里做了什么 */
export const auditLogs = sqliteTable(
  'audit_logs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    actorId: integer('actor_id').references(() => users.id, { onDelete: 'set null' }),
    actorName: text('actor_name', { length: 50 }),
    action: text('action', { length: 50 }).notNull(),
    entityType: text('entity_type', { length: 30 }).notNull(),
    entityId: integer('entity_id'),
    before: text('before_json', { mode: 'json' }).$type<unknown>(),
    after: text('after_json', { mode: 'json' }).$type<unknown>(),
    ip: text('ip', { length: 45 }),
    userAgent: text('user_agent', { length: 300 }),
    ...createdAtOnly(),
  },
  (t) => [
    index('audit_logs_entity_idx').on(t.entityType, t.entityId),
    index('audit_logs_actor_idx').on(t.actorId),
    index('audit_logs_created_idx').on(t.createdAt),
  ],
);

export const notifications = sqliteTable(
  'notifications',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: text('type', { length: 30 }).notNull(),
    title: text('title', { length: 200 }).notNull(),
    content: text('content'),
    linkUrl: text('link_url', { length: 300 }),
    isRead: integer('is_read', { mode: 'boolean' }).notNull().default(false),
    readAt: integer('read_at', { mode: 'timestamp_ms' }),
    ...createdAtOnly(),
  },
  (t) => [index('notifications_user_read_idx').on(t.userId, t.isRead)],
);

export const sysConfigs = sqliteTable('sys_configs', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  description: text('description', { length: 200 }),
  updatedBy: integer('updated_by').references(() => users.id),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .default(nowMs)
    .$onUpdate(() => new Date()),
});

/** 编号流水，如 SO-20261216 */
export const sequences = sqliteTable('sequences', {
  seqKey: text('seq_key').primaryKey(),
  currentValue: integer('current_value').notNull().default(0),
});
