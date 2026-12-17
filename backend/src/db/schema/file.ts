import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { users } from './iam.js';
import { orders } from './order.js';
import { orderChanges, orderStages, reviewFindings, stageSubmissions } from './workflow.js';

export const FILE_CATEGORIES = ['input', 'deliverable', 'evidence', 'attachment', 'other'] as const;

/**
 * 文件元数据。物理文件在存储目录或对象存储里，这里只存元数据。
 * 版本键 = 订单 + 环节 + 类别 + 原始文件名。
 */
export const files = sqliteTable(
  'files',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    orderId: integer('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    orderStageId: integer('order_stage_id').references(() => orderStages.id, {
      onDelete: 'set null',
    }),
    submissionId: integer('submission_id').references(() => stageSubmissions.id, {
      onDelete: 'set null',
    }),
    findingId: integer('finding_id').references(() => reviewFindings.id, { onDelete: 'set null' }),
    // 与 reviews 表互相引用，这里不加外键
    reviewId: integer('review_id'),
    /** 变更单的附件（新原理图、新要求文件） */
    changeId: integer('change_id').references(() => orderChanges.id, { onDelete: 'set null' }),
    category: text('category', { enum: FILE_CATEGORIES }).notNull(),
    originalName: text('original_name', { length: 255 }).notNull(),
    relativePath: text('relative_path', { length: 500 }),
    fileExt: text('file_ext', { length: 20 }),
    fileSize: integer('file_size').notNull(),
    sha256: text('sha256', { length: 64 }).notNull(),
    storageKey: text('storage_key', { length: 500 }).notNull(),
    version: integer('version').notNull().default(1),
    isLatest: integer('is_latest', { mode: 'boolean' }).notNull().default(true),
    uploadedBy: integer('uploaded_by')
      .notNull()
      .references(() => users.id),
    uploadedAt: integer('uploaded_at', { mode: 'timestamp_ms' }).notNull(),
    isDeleted: integer('is_deleted', { mode: 'boolean' }).notNull().default(false),
    deletedBy: integer('deleted_by').references(() => users.id),
    deletedAt: integer('deleted_at', { mode: 'timestamp_ms' }),
  },
  (t) => [
    index('files_order_sha_idx').on(t.orderId, t.sha256),
    index('files_version_key_idx').on(t.orderId, t.orderStageId, t.category, t.originalName),
    index('files_submission_idx').on(t.submissionId),
  ],
);
