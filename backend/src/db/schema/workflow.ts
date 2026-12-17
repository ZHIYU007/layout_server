import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { createdAtOnly, timestamps } from './_helpers.js';
import { users } from './iam.js';
import { orders } from './order.js';

export const STAGE_STATUSES = [
  'not_started',
  'in_progress',
  'pending_review',
  'pending_confirm',
  'rework',
  'completed',
  'skipped',
] as const;

export const CONFIRM_MODES = ['required', 'optional', 'on_issue', 'none'] as const;

export const REVIEW_REASON_CATEGORIES = [
  'design_error',
  'unclear_requirement',
  'customer_change',
  'spec_violation',
  'other',
] as const;

/** 环节模板：4 个审核点的定义，代码不写死环节 */
export const stageTemplates = sqliteTable('stage_templates', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code', { length: 30 }).notNull().unique(),
  seq: integer('seq').notNull(),
  name: text('name', { length: 50 }).notNull(),
  description: text('description'),
  /** 允许提交该环节的角色：designer（设计方产出）或 admin；sales 保留给将来可能新增的销售环节 */
  submitRole: text('submit_role', { enum: ['sales', 'admin', 'designer'] }).notNull(),
  customerConfirmMode: text('customer_confirm_mode', { enum: CONFIRM_MODES }).notNull(),
  defaultDays: integer('default_days').notNull(),
  deliverables: text('deliverables_json', { mode: 'json' }).$type<string[]>().notNull(),
  checklist: text('checklist_json', { mode: 'json' }).$type<string[]>().notNull(),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
});

/** 订单的环节实例，每单 4 个 */
export const orderStages = sqliteTable(
  'order_stages',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    orderId: integer('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    templateId: integer('template_id')
      .notNull()
      .references(() => stageTemplates.id),
    seq: integer('seq').notNull(),
    name: text('name', { length: 50 }).notNull(),
    status: text('status', { enum: STAGE_STATUSES }).notNull().default('not_started'),
    round: integer('round').notNull().default(0),
    customerConfirmMode: text('customer_confirm_mode', { enum: CONFIRM_MODES }).notNull(),
    plannedDate: text('planned_date'), // YYYY-MM-DD
    reviewerId: integer('reviewer_id').references(() => users.id),
    startedAt: integer('started_at', { mode: 'timestamp_ms' }),
    lastSubmittedAt: integer('last_submitted_at', { mode: 'timestamp_ms' }),
    internalReviewedAt: integer('internal_reviewed_at', { mode: 'timestamp_ms' }),
    customerConfirmedAt: integer('customer_confirmed_at', { mode: 'timestamp_ms' }),
    completedAt: integer('completed_at', { mode: 'timestamp_ms' }),
    hasOpenIssues: integer('has_open_issues', { mode: 'boolean' }).notNull().default(false),
    issueNote: text('issue_note'),
    skipReason: text('skip_reason'),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('order_stages_order_seq_uniq').on(t.orderId, t.seq),
    index('order_stages_status_idx').on(t.status),
  ],
);

/** 每次提交一条记录，round 即第几轮 */
export const stageSubmissions = sqliteTable(
  'stage_submissions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    orderStageId: integer('order_stage_id')
      .notNull()
      .references(() => orderStages.id, { onDelete: 'cascade' }),
    round: integer('round').notNull(),
    submittedBy: integer('submitted_by')
      .notNull()
      .references(() => users.id),
    submitNote: text('submit_note'),
    missingNote: text('missing_note'),
    submittedAt: integer('submitted_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [uniqueIndex('stage_submissions_stage_round_uniq').on(t.orderStageId, t.round)],
);

/** 审核决策：内部审核或客户确认 */
export const reviews = sqliteTable(
  'reviews',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    orderStageId: integer('order_stage_id')
      .notNull()
      .references(() => orderStages.id, { onDelete: 'cascade' }),
    submissionId: integer('submission_id')
      .notNull()
      .references(() => stageSubmissions.id, { onDelete: 'cascade' }),
    reviewType: text('review_type', { enum: ['internal', 'customer'] }).notNull(),
    decision: text('decision', { enum: ['approved', 'rejected'] }).notNull(),
    // 客户确认人可能不是系统用户，所以单独存姓名
    reviewerUserId: integer('reviewer_user_id').references(() => users.id, { onDelete: 'set null' }),
    reviewerName: text('reviewer_name', { length: 50 }).notNull(),
    channel: text('channel', {
      enum: ['system', 'email', 'wechat', 'phone', 'meeting', 'other'],
    }),
    reasonCategory: text('reason_category', { enum: REVIEW_REASON_CATEGORIES }),
    comment: text('comment'),
    /** 退回时给设计师的说明，设计师只看得到这一句 */
    designerNote: text('designer_note'),
    // 与 files 表互相引用，这里不加外键
    evidenceFileId: integer('evidence_file_id'),
    reviewedAt: integer('reviewed_at', { mode: 'timestamp_ms' }).notNull(),
    ...createdAtOnly(),
  },
  (t) => [
    index('reviews_stage_idx').on(t.orderStageId),
    index('reviews_submission_idx').on(t.submissionId),
  ],
);

/** 审核意见条目，逐条闭环 */
export const reviewFindings = sqliteTable(
  'review_findings',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    orderStageId: integer('order_stage_id')
      .notNull()
      .references(() => orderStages.id, { onDelete: 'cascade' }),
    submissionId: integer('submission_id').references(() => stageSubmissions.id, {
      onDelete: 'set null',
    }),
    reviewId: integer('review_id').references(() => reviews.id, { onDelete: 'set null' }),
    severity: text('severity', { enum: ['critical', 'major', 'minor'] }).notNull(),
    content: text('content').notNull(),
    visibility: text('visibility', { enum: ['internal', 'customer', 'designer'] })
      .notNull()
      .default('internal'),
    status: text('status', { enum: ['open', 'resolved', 'closed'] }).notNull().default('open'),
    resolutionNote: text('resolution_note'),
    createdBy: integer('created_by')
      .notNull()
      .references(() => users.id),
    resolvedBy: integer('resolved_by').references(() => users.id),
    resolvedAt: integer('resolved_at', { mode: 'timestamp_ms' }),
    closedBy: integer('closed_by').references(() => users.id),
    closedAt: integer('closed_at', { mode: 'timestamp_ms' }),
    ...createdAtOnly(),
  },
  (t) => [
    index('review_findings_stage_idx').on(t.orderStageId),
    index('review_findings_status_idx').on(t.status),
  ],
);

export const CHANGE_TYPES = ['schematic', 'requirement', 'other'] as const;

/**
 * 变更单：画到一半时原理图或需求变了，由管理员登记。
 * 登记即生效：受影响且已结束的环节回到整改中，承诺交期可以一并更新。
 */
export const orderChanges = sqliteTable(
  'order_changes',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    orderId: integer('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    /** 订单内第几次变更 */
    seq: integer('seq').notNull(),
    type: text('type', { enum: CHANGE_TYPES }).notNull(),
    description: text('description').notNull(),
    previousPromisedDate: text('previous_promised_date'),
    newPromisedDate: text('new_promised_date'),
    createdBy: integer('created_by')
      .notNull()
      .references(() => users.id),
    ...timestamps(),
  },
  (t) => [uniqueIndex('order_changes_order_seq_uniq').on(t.orderId, t.seq)],
);

/** 变更影响到的环节。环节再次完成后，这次变更才算完成 */
export const orderChangeStages = sqliteTable(
  'order_change_stages',
  {
    changeId: integer('change_id')
      .notNull()
      .references(() => orderChanges.id, { onDelete: 'cascade' }),
    orderStageId: integer('order_stage_id')
      .notNull()
      .references(() => orderStages.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.changeId, t.orderStageId] })],
);

/** 环节与订单的状态变更历史，订单时间轴用 */
export const stageHistories = sqliteTable(
  'stage_histories',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    orderId: integer('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    orderStageId: integer('order_stage_id').references(() => orderStages.id, {
      onDelete: 'set null',
    }),
    fromStatus: text('from_status', { length: 20 }),
    toStatus: text('to_status', { length: 20 }).notNull(),
    action: text('action', { length: 30 }).notNull(),
    operatorId: integer('operator_id')
      .notNull()
      .references(() => users.id),
    remark: text('remark'),
    ...createdAtOnly(),
  },
  (t) => [index('stage_histories_order_idx').on(t.orderId, t.createdAt)],
);
