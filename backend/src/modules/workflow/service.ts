import { and, asc, count, desc, eq, lt, notInArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { AuthUser } from '../../core/auth.js';
import { writeAudit } from '../../core/audit.js';
import { addDays, todayStr } from '../../core/datetime.js';
import { badRequest, conflict, forbidden, notFound } from '../../core/errors.js';
import { notify } from '../../core/notify.js';
import { hasPermission, hasRole } from '../../core/rbac.js';
import { dataScope } from '../../core/scope.js';
import type { Db, DbExecutor } from '../../db/index.js';
import {
  CHANGE_TYPES,
  orderChanges,
  orderChangeStages,
  orderStages,
  orders,
  REVIEW_REASON_CATEGORIES,
  reviewFindings,
  reviews,
  stageHistories,
  stageSubmissions,
  stageTemplates,
  users,
} from '../../db/schema/index.js';
import { dateStr, loadOrder, type RequestMeta } from '../order/service.js';
import {
  bindAttachments,
  bindChangeAttachments,
  bindEvidence,
  bindReviewAttachments,
  bindStageFiles,
  designerVisibleFiles,
  listChangeFiles,
  listStageFiles,
  loadEvidenceFile,
  reviewerVisibleFiles,
  unboundStageFiles,
} from '../file/service.js';
import { nextStageStatus, type StageContext, type StageStatus } from './state-machine.js';

export const submitSchema = z.object({
  submitNote: z.string().trim().max(2000).nullish(),
  missingNote: z.string().trim().max(2000).nullish(),
  hasOpenIssues: z.boolean().optional(),
  issueNote: z.string().trim().max(2000).nullish(),
});

export const findingInputSchema = z.object({
  severity: z.enum(['critical', 'major', 'minor']),
  content: z.string().trim().min(1).max(5000),
  visibility: z.enum(['internal', 'customer', 'designer']).optional(),
  /** 事先上传的截图等附件 */
  attachmentFileIds: z.array(z.coerce.number().int().positive()).max(20).optional(),
});

export const reviewSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  comment: z.string().trim().max(5000).nullish(),
  reasonCategory: z.enum(REVIEW_REASON_CATEGORIES).optional(),
  hasOpenIssues: z.boolean().optional(),
  issueNote: z.string().trim().max(2000).nullish(),
  findings: z.array(findingInputSchema).max(100).optional(),
  /** 审核说明的截图附件，事先上传，审核时一起绑定到审核记录 */
  attachmentFileIds: z.array(z.coerce.number().int().positive()).max(20).optional(),
  /** 退回时必填：给设计师的说明 */
  designerNote: z.string().trim().max(5000).nullish(),
});

export const confirmSchema = z.object({
  decision: z.enum(['confirmed', 'rejected']),
  customerName: z.string().trim().min(1).max(50),
  channel: z.enum(['system', 'email', 'wechat', 'phone', 'meeting', 'other']),
  comment: z.string().trim().max(5000).nullish(),
  reasonCategory: z.enum(REVIEW_REASON_CATEGORIES).optional(),
  evidenceFileId: z.coerce.number().int().positive().nullish(),
});

export const resolveSchema = z.object({
  resolutionNote: z.string().trim().min(1).max(5000),
});

export type SubmitInput = z.infer<typeof submitSchema>;
export type ReviewInput = z.infer<typeof reviewSchema>;
export type ConfirmInput = z.infer<typeof confirmSchema>;
export type FindingInput = z.infer<typeof findingInputSchema>;

type OrderRow = typeof orders.$inferSelect;
type StageRow = typeof orderStages.$inferSelect;
type TemplateRow = typeof stageTemplates.$inferSelect;

function loadStage(db: DbExecutor, user: AuthUser, orderId: number, seq: number) {
  const order = loadOrder(db, user, orderId);
  const stage = db
    .select()
    .from(orderStages)
    .where(and(eq(orderStages.orderId, orderId), eq(orderStages.seq, seq)))
    .get();
  if (!stage) throw notFound('环节不存在');
  return { order, stage };
}

function loadStageById(db: DbExecutor, user: AuthUser, stageId: number) {
  const stage = db.select().from(orderStages).where(eq(orderStages.id, stageId)).get();
  if (!stage) throw notFound('环节不存在');
  const order = loadOrder(db, user, stage.orderId);
  return { order, stage };
}

function loadTemplate(db: DbExecutor, stage: StageRow): TemplateRow {
  const template = db
    .select()
    .from(stageTemplates)
    .where(eq(stageTemplates.id, stage.templateId))
    .get();
  if (!template) throw new Error('环节模板缺失');
  return template;
}

/** 只有进行中和待验收的订单可以推进环节 */
function assertOrderOperable(order: OrderRow): void {
  if (order.status !== 'in_progress' && order.status !== 'pending_accept') {
    throw badRequest('订单当前不处于可推进状态');
  }
}

function stageContext(
  order: OrderRow,
  stage: StageRow,
  overrides: Partial<StageContext> = {},
): StageContext {
  return {
    seq: stage.seq,
    customerConfirmMode: stage.customerConfirmMode,
    routingNeedsCustomerConfirm: order.routingNeedsCustomerConfirm,
    hasOpenIssues: stage.hasOpenIssues,
    hasFindings: false,
    ...overrides,
  };
}

/** 设计师自己负责的环节：整单的设计师，且环节由设计方提交（③④⑤） */
function isOwnStage(user: AuthUser, order: OrderRow, template: TemplateRow): boolean {
  return hasRole(user, 'designer') && order.designerId === user.id && template.submitRole === 'designer';
}

/** 管理员可提交任何环节；销售只能提交环节 ①；设计师只能提交自己订单里由设计方提交的环节 */
function canSubmit(user: AuthUser, order: OrderRow, template: TemplateRow): boolean {
  if (!hasPermission(user, 'stage:submit')) return false;
  if (hasRole(user, 'admin')) return true;
  if (template.submitRole === 'sales') return hasRole(user, 'sales');
  if (template.submitRole === 'designer') return isOwnStage(user, order, template);
  return false;
}

/** 管理员可开始任何环节；设计师只能开始自己负责的环节 */
function canStart(user: AuthUser, order: OrderRow, template: TemplateRow): boolean {
  if (!hasPermission(user, 'stage:start')) return false;
  if (hasRole(user, 'admin')) return true;
  return isOwnStage(user, order, template);
}

/** 环节是否指派给该审核人。环节没有单独指定时看订单的默认审核人 */
function isAssignedReviewer(user: AuthUser, stage: StageRow, order: OrderRow): boolean {
  const reviewerId = stage.reviewerId ?? order.reviewerId;
  return reviewerId !== null && reviewerId === user.id;
}

/** 审核人必须是该环节指定的人，管理员可以代审 */
function canReview(user: AuthUser, stage: StageRow, order: OrderRow): boolean {
  if (!hasPermission(user, 'stage:review')) return false;
  if (hasRole(user, 'admin')) return true;
  return isAssignedReviewer(user, stage, order);
}

/**
 * 提意见、关闭意见：审核人只限自己负责的当前环节（待审核、整改中），上下游只读。
 * 通过前所有意见都要关闭，所以关闭也只在当前环节做。
 */
function canRaiseFinding(user: AuthUser, stage: StageRow, order: OrderRow): boolean {
  if (!hasPermission(user, 'finding:create') || !hasPermission(user, 'finding:close')) return false;
  if (hasRole(user, 'admin')) return true;
  return (
    isAssignedReviewer(user, stage, order) &&
    (stage.status === 'pending_review' || stage.status === 'rework')
  );
}

type FindingRow = typeof reviewFindings.$inferSelect;

/** 这个环节里谁能填写整改说明：管理员不限；销售限环节 ①；设计师限自己负责的环节 */
function canResolveOnStage(user: AuthUser, order: OrderRow, template: TemplateRow): boolean {
  if (!hasPermission(user, 'finding:resolve')) return false;
  if (hasRole(user, 'admin')) return true;
  if (hasRole(user, 'sales')) return template.submitRole === 'sales';
  return isOwnStage(user, order, template);
}

/** 设计师只能处理对他可见的意见 */
function canResolveFinding(
  user: AuthUser,
  order: OrderRow,
  template: TemplateRow,
  finding: FindingRow,
): boolean {
  if (!canResolveOnStage(user, order, template)) return false;
  if (hasRole(user, 'admin') || hasRole(user, 'sales')) return true;
  return finding.visibility === 'designer';
}

/** 序号在 seq 之前、还没完成或跳过的环节 */
function unfinishedBefore(db: DbExecutor, orderId: number, seq: number): string[] {
  return db
    .select({ name: orderStages.name })
    .from(orderStages)
    .where(
      and(
        eq(orderStages.orderId, orderId),
        lt(orderStages.seq, seq),
        notInArray(orderStages.status, ['completed', 'skipped']),
      ),
    )
    .all()
    .map((row) => row.name);
}

/** 根据各环节状态回写订单的当前环节和订单状态 */
function syncOrderProgress(tx: DbExecutor, orderId: number): void {
  const order = tx.select().from(orders).where(eq(orders.id, orderId)).get();
  if (!order || (order.status !== 'in_progress' && order.status !== 'pending_accept')) return;

  const stages = tx
    .select({ seq: orderStages.seq, status: orderStages.status })
    .from(orderStages)
    .where(eq(orderStages.orderId, orderId))
    .orderBy(asc(orderStages.seq))
    .all();
  const open = stages.filter(
    (stage) => stage.status !== 'completed' && stage.status !== 'skipped',
  );

  let status: 'in_progress' | 'pending_accept' | 'completed' = 'in_progress';
  if (open.length === 0) {
    status = 'completed';
  } else if (open[0]!.seq === 5 && open[0]!.status === 'pending_confirm') {
    status = 'pending_accept';
  }
  const currentStageSeq = open[0]?.seq ?? null;

  if (status !== order.status || currentStageSeq !== order.currentStageSeq) {
    tx.update(orders).set({ status, currentStageSeq }).where(eq(orders.id, orderId)).run();
  }
}

/**
 * 写入状态变更。要求当前状态与读取时一致，防止两个人同时操作。
 * 状态、状态历史、订单进度在同一个事务里完成。
 */
function applyTransition(
  tx: DbExecutor,
  order: OrderRow,
  stage: StageRow,
  next: StageStatus,
  action: string,
  actorId: number,
  patch: Partial<typeof orderStages.$inferInsert> = {},
  remark?: string,
): void {
  const result = tx
    .update(orderStages)
    .set({ status: next, ...patch })
    .where(and(eq(orderStages.id, stage.id), eq(orderStages.status, stage.status)))
    .run();
  if (result.changes !== 1) throw conflict('环节状态已变化，请刷新后重试');

  tx.insert(stageHistories)
    .values({
      orderId: order.id,
      orderStageId: stage.id,
      fromStatus: stage.status,
      toStatus: next,
      action,
      operatorId: actorId,
      remark: remark ?? null,
    })
    .run();

  syncOrderProgress(tx, order.id);
}

function latestSubmission(tx: DbExecutor, stage: StageRow) {
  const submission = tx
    .select()
    .from(stageSubmissions)
    .where(
      and(eq(stageSubmissions.orderStageId, stage.id), eq(stageSubmissions.round, stage.round)),
    )
    .get();
  if (!submission) throw conflict('未找到本轮提交记录，请刷新后重试');
  return submission;
}

/**
 * 环节在订单里的显示序号：排在它前面的环节数 + 1。
 * 库里存的 seq 从 2 开始（原环节 ① 已取消），不能直接拿来显示。
 */
function stageNo(db: DbExecutor, stage: StageRow): number {
  const row = db
    .select({ value: count() })
    .from(orderStages)
    .where(and(eq(orderStages.orderId, stage.orderId), lt(orderStages.seq, stage.seq)))
    .get();
  return (row?.value ?? 0) + 1;
}

function stageLabel(db: DbExecutor, order: OrderRow, stage: StageRow): string {
  return `${order.orderNo} 环节 ${stageNo(db, stage)}「${stage.name}」`;
}

function auditStageAction(
  tx: DbExecutor,
  actor: AuthUser,
  order: OrderRow,
  stage: StageRow,
  action: string,
  meta: RequestMeta,
  after?: unknown,
): void {
  writeAudit(tx, {
    actorId: actor.id,
    actorName: actor.realName,
    action: `stage.${action}`,
    entityType: 'order_stage',
    entityId: stage.id,
    after: after ?? { orderId: order.id, seq: stage.seq },
    ...meta,
  });
}

// ---- 环节操作 ----

export function startStage(
  db: Db,
  actor: AuthUser,
  orderId: number,
  seq: number,
  meta: RequestMeta,
): void {
  const { order, stage } = loadStage(db, actor, orderId, seq);
  assertOrderOperable(order);

  const template = loadTemplate(db, stage);
  if (!canStart(actor, order, template)) throw forbidden('无权开始该环节');

  // 第一个环节可以直接开始；之后的环节要求前面的环节都已完成或跳过
  const blockers = unfinishedBefore(db, order.id, stage.seq);
  if (blockers.length > 0) {
    throw badRequest(`前置环节未完成：${blockers.join('、')}`);
  }

  const next = nextStageStatus(stage.status, 'start', stageContext(order, stage));
  db.transaction((tx) => {
    applyTransition(tx, order, stage, next, 'start', actor.id, { startedAt: new Date() });
    auditStageAction(tx, actor, order, stage, 'start', meta);
  });
}

export function skipStage(
  db: Db,
  actor: AuthUser,
  orderId: number,
  seq: number,
  reason: string,
  meta: RequestMeta,
): void {
  const { order, stage } = loadStage(db, actor, orderId, seq);
  assertOrderOperable(order);

  const next = nextStageStatus(stage.status, 'skip', stageContext(order, stage));
  db.transaction((tx) => {
    applyTransition(
      tx,
      order,
      stage,
      next,
      'skip',
      actor.id,
      { skipReason: reason, completedAt: new Date() },
      reason,
    );
    auditStageAction(tx, actor, order, stage, 'skip', meta, { reason });
  });
}

export function submitStage(
  db: Db,
  actor: AuthUser,
  orderId: number,
  seq: number,
  input: SubmitInput,
  meta: RequestMeta,
): void {
  const { order, stage } = loadStage(db, actor, orderId, seq);
  assertOrderOperable(order);

  const template = loadTemplate(db, stage);
  if (!canSubmit(actor, order, template)) throw forbidden('无权提交该环节');

  // 最终交付：前面的环节全部完成后才能提交
  if (stage.seq === 5) {
    const blockers = unfinishedBefore(db, order.id, 5);
    if (blockers.length > 0) {
      throw badRequest(`设计评审过程尚未完成：${blockers.join('、')}`);
    }
  }

  // 整改后重新提交：每条意见都要先填写整改说明。设计师看不到内部意见，只检查对他可见的
  if (stage.status === 'rework') {
    const conditions = [
      eq(reviewFindings.orderStageId, stage.id),
      eq(reviewFindings.status, 'open'),
    ];
    if (!hasRole(actor, 'admin') && !hasRole(actor, 'sales')) {
      conditions.push(eq(reviewFindings.visibility, 'designer'));
    }
    const open =
      db
        .select({ value: count() })
        .from(reviewFindings)
        .where(and(...conditions))
        .get()?.value ?? 0;
    if (open > 0) throw badRequest(`还有 ${open} 条审核意见未填写整改说明`);
  }

  // 每一轮提交都要有交付物；本轮上传的文件随提交记录一起归档
  const pendingFiles = unboundStageFiles(db, order.id, stage.id);
  if (!pendingFiles.some((file) => file.category === 'deliverable')) {
    throw badRequest('请先上传本环节的交付物再提交');
  }

  const next = nextStageStatus(stage.status, 'submit', stageContext(order, stage));
  const round = stage.round + 1;
  const resubmit = stage.status === 'rework';

  db.transaction((tx) => {
    const submission = tx
      .insert(stageSubmissions)
      .values({
        orderStageId: stage.id,
        round,
        submittedBy: actor.id,
        submitNote: input.submitNote ?? null,
        missingNote: input.missingNote ?? null,
        submittedAt: new Date(),
      })
      .returning({ id: stageSubmissions.id })
      .get();

    const bound = bindStageFiles(tx, order.id, stage.id, submission.id);

    applyTransition(
      tx,
      order,
      stage,
      next,
      resubmit ? 'resubmit' : 'submit',
      actor.id,
      {
        round,
        lastSubmittedAt: new Date(),
        hasOpenIssues: input.hasOpenIssues ?? false,
        issueNote: input.issueNote ?? null,
      },
      input.submitNote ?? undefined,
    );

    auditStageAction(tx, actor, order, stage, resubmit ? 'resubmit' : 'submit', meta, {
      round,
      submissionId: submission.id,
      fileCount: bound,
    });
    notify(
      tx,
      [stage.reviewerId ?? order.reviewerId],
      {
        type: 'stage.pending_review',
        title: `待审核：${stageLabel(tx, order, stage)}`,
        content: `第 ${round} 轮提交`,
        linkUrl: `/orders/${order.id}`,
      },
      actor.id,
    );
  });
}

export function reviewStage(
  db: Db,
  actor: AuthUser,
  orderId: number,
  seq: number,
  input: ReviewInput,
  meta: RequestMeta,
): void {
  const { order, stage } = loadStage(db, actor, orderId, seq);
  assertOrderOperable(order);
  if (!canReview(actor, stage, order)) throw forbidden('只有该环节的审核人可以审核');

  const approve = input.decision === 'approved';
  const newFindings = input.findings ?? [];

  if (approve && newFindings.length > 0) throw badRequest('通过时不能附带审核意见');
  if (!approve && !input.reasonCategory) throw badRequest('退回时必须选择原因分类');
  if (!approve && !input.designerNote) throw badRequest('退回时必须填写给设计师的说明');

  const existing = db
    .select({
      id: reviewFindings.id,
      status: reviewFindings.status,
    })
    .from(reviewFindings)
    .where(eq(reviewFindings.orderStageId, stage.id))
    .all();

  // 通过前所有意见都要关闭：审核人只能在当前环节关闭意见，遗留的未关闭意见会没人处理
  if (approve) {
    const blocking = existing.filter((finding) => finding.status !== 'closed');
    if (blocking.length > 0) {
      throw badRequest(`还有 ${blocking.length} 条意见未关闭，不能通过`);
    }
  }

  const hasOpenIssues = input.hasOpenIssues ?? stage.hasOpenIssues;
  const next = nextStageStatus(stage.status, approve ? 'approve' : 'reject', stageContext(order, stage, {
    hasOpenIssues,
    hasFindings: newFindings.length > 0 || existing.some((finding) => finding.status !== 'closed'),
  }));

  db.transaction((tx) => {
    const submission = latestSubmission(tx, stage);
    const review = tx
      .insert(reviews)
      .values({
        orderStageId: stage.id,
        submissionId: submission.id,
        reviewType: 'internal',
        decision: input.decision,
        reviewerUserId: actor.id,
        reviewerName: actor.realName,
        reasonCategory: approve ? null : (input.reasonCategory ?? null),
        comment: input.comment ?? null,
        designerNote: input.designerNote ?? null,
        reviewedAt: new Date(),
      })
      .returning({ id: reviews.id })
      .get();

    for (const finding of newFindings) {
      const created = tx
        .insert(reviewFindings)
        .values({
          orderStageId: stage.id,
          submissionId: submission.id,
          reviewId: review.id,
          severity: finding.severity,
          content: finding.content,
          // 退回是退回给设计师，意见默认对他可见
          visibility: finding.visibility ?? 'designer',
          createdBy: actor.id,
        })
        .returning({ id: reviewFindings.id })
        .get();
      bindAttachments(tx, order.id, finding.attachmentFileIds ?? [], created.id, review.id);
    }
    bindReviewAttachments(tx, order.id, input.attachmentFileIds ?? [], review.id);

    const patch: Partial<typeof orderStages.$inferInsert> = {
      internalReviewedAt: new Date(),
      hasOpenIssues,
      issueNote: input.issueNote ?? stage.issueNote,
    };
    if (next === 'completed') patch.completedAt = new Date();

    applyTransition(
      tx,
      order,
      stage,
      next,
      approve ? 'approve' : 'reject',
      actor.id,
      patch,
      input.comment ?? undefined,
    );

    auditStageAction(tx, actor, order, stage, approve ? 'approve' : 'reject', meta, {
      round: stage.round,
      reviewId: review.id,
      decision: input.decision,
      reasonCategory: input.reasonCategory ?? null,
      findingsAdded: newFindings.length,
    });
    // 通知里只放给设计师的说明，内部审核说明不外发
    notify(
      tx,
      [order.pmOwnerId, submission.submittedBy, order.designerId],
      {
        type: approve ? 'stage.approved' : 'stage.rejected',
        title: `${approve ? '审核通过' : '审核退回'}：${stageLabel(tx, order, stage)}`,
        content: input.designerNote ?? undefined,
        linkUrl: `/orders/${order.id}`,
      },
      actor.id,
    );
  });
}

export function confirmStage(
  db: Db,
  actor: AuthUser,
  orderId: number,
  seq: number,
  input: ConfirmInput,
  meta: RequestMeta,
): void {
  const { order, stage } = loadStage(db, actor, orderId, seq);
  assertOrderOperable(order);

  const confirmed = input.decision === 'confirmed';
  if (!confirmed && !input.comment) throw badRequest('客户退回时必须填写原因');

  // 邮件、微信确认要有截图或邮件附件作为凭证
  const needsEvidence = input.channel === 'email' || input.channel === 'wechat';
  if (needsEvidence && !input.evidenceFileId) {
    throw badRequest('邮件或微信确认需要上传确认凭证');
  }
  const evidence = input.evidenceFileId
    ? loadEvidenceFile(db, order.id, input.evidenceFileId)
    : null;

  const next = nextStageStatus(
    stage.status,
    confirmed ? 'confirm' : 'customer_reject',
    stageContext(order, stage),
  );

  db.transaction((tx) => {
    const submission = latestSubmission(tx, stage);
    const review = tx
      .insert(reviews)
      .values({
        orderStageId: stage.id,
        submissionId: submission.id,
        reviewType: 'customer',
        decision: confirmed ? 'approved' : 'rejected',
        // 代录人记在 reviewer_user_id，客户姓名记在 reviewer_name
        reviewerUserId: actor.id,
        reviewerName: input.customerName,
        channel: input.channel,
        reasonCategory: confirmed ? null : (input.reasonCategory ?? 'customer_change'),
        comment: input.comment ?? null,
        evidenceFileId: evidence?.id ?? null,
        reviewedAt: new Date(),
      })
      .returning({ id: reviews.id })
      .get();
    if (evidence) bindEvidence(tx, evidence.id, review.id);

    const patch: Partial<typeof orderStages.$inferInsert> = { customerConfirmedAt: new Date() };
    if (next === 'completed') patch.completedAt = new Date();

    applyTransition(
      tx,
      order,
      stage,
      next,
      confirmed ? 'confirm' : 'customer_reject',
      actor.id,
      patch,
      input.comment ?? undefined,
    );

    auditStageAction(tx, actor, order, stage, confirmed ? 'confirm' : 'customer_reject', meta, {
      round: stage.round,
      decision: input.decision,
      customerName: input.customerName,
      channel: input.channel,
    });
    notify(
      tx,
      [order.pmOwnerId, order.salesOwnerId, stage.reviewerId ?? order.reviewerId],
      {
        type: confirmed ? 'stage.confirmed' : 'stage.customer_rejected',
        title: `客户${confirmed ? '确认' : '退回'}：${stageLabel(tx, order, stage)}`,
        content: input.comment ?? undefined,
        linkUrl: `/orders/${order.id}`,
      },
      actor.id,
    );
    // 设计师只知道结果，看不到客户确认人、渠道和说明
    notify(
      tx,
      [order.designerId],
      {
        type: confirmed ? 'stage.customer_confirmed' : 'stage.customer_rejected',
        title: `客户已${confirmed ? '确认' : '退回'}：${stageLabel(tx, order, stage)}`,
        linkUrl: `/orders/${order.id}`,
      },
      actor.id,
    );
  });
}

// ---- 审核意见 ----

export function createFinding(
  db: Db,
  actor: AuthUser,
  stageId: number,
  input: FindingInput,
  meta: RequestMeta,
) {
  const { order, stage } = loadStageById(db, actor, stageId);
  if (!canRaiseFinding(actor, stage, order)) {
    throw forbidden('只能对指派给自己的当前环节提意见');
  }

  return db.transaction((tx) => {
    const created = tx
      .insert(reviewFindings)
      .values({
        orderStageId: stage.id,
        severity: input.severity,
        content: input.content,
        // 审核人提的意见默认给设计师看；管理员自己记的默认仅内部
        visibility: input.visibility ?? (hasRole(actor, 'admin') ? 'internal' : 'designer'),
        createdBy: actor.id,
      })
      .returning()
      .get();
    bindAttachments(tx, order.id, input.attachmentFileIds ?? [], created.id, null);
    auditStageAction(tx, actor, order, stage, 'finding.create', meta, {
      findingId: created.id,
      severity: created.severity,
    });
    return created;
  });
}

export function resolveFinding(
  db: Db,
  actor: AuthUser,
  findingId: number,
  resolutionNote: string,
  meta: RequestMeta,
) {
  const finding = db.select().from(reviewFindings).where(eq(reviewFindings.id, findingId)).get();
  if (!finding) throw notFound('审核意见不存在');
  const { order, stage } = loadStageById(db, actor, finding.orderStageId);
  if (!canResolveFinding(actor, order, loadTemplate(db, stage), finding)) {
    throw forbidden('无权填写该意见的整改说明');
  }
  if (finding.status !== 'open') throw badRequest('该意见已处理，不能重复填写整改说明');

  return db.transaction((tx) => {
    const result = tx
      .update(reviewFindings)
      .set({
        status: 'resolved',
        resolutionNote,
        resolvedBy: actor.id,
        resolvedAt: new Date(),
      })
      .where(and(eq(reviewFindings.id, findingId), eq(reviewFindings.status, 'open')))
      .run();
    if (result.changes !== 1) throw conflict('该意见状态已变化，请刷新后重试');

    auditStageAction(tx, actor, order, stage, 'finding.resolve', meta, { findingId });
    return tx.select().from(reviewFindings).where(eq(reviewFindings.id, findingId)).get();
  });
}

export function closeFinding(db: Db, actor: AuthUser, findingId: number, meta: RequestMeta) {
  const finding = db.select().from(reviewFindings).where(eq(reviewFindings.id, findingId)).get();
  if (!finding) throw notFound('审核意见不存在');
  const { order, stage } = loadStageById(db, actor, finding.orderStageId);
  if (!canRaiseFinding(actor, stage, order)) {
    throw forbidden('只能关闭指派给自己的当前环节里的意见');
  }
  if (finding.status === 'closed') throw badRequest('该意见已关闭');

  return db.transaction((tx) => {
    const result = tx
      .update(reviewFindings)
      .set({ status: 'closed', closedBy: actor.id, closedAt: new Date() })
      .where(and(eq(reviewFindings.id, findingId), eq(reviewFindings.status, finding.status)))
      .run();
    if (result.changes !== 1) throw conflict('该意见状态已变化，请刷新后重试');

    auditStageAction(tx, actor, order, stage, 'finding.close', meta, { findingId });
    return tx.select().from(reviewFindings).where(eq(reviewFindings.id, findingId)).get();
  });
}

// ---- 查询 ----

function stagePermissions(user: AuthUser, order: OrderRow, stage: StageRow, template: TemplateRow) {
  const operable = order.status === 'in_progress' || order.status === 'pending_accept';
  return {
    canStart: operable && stage.status === 'not_started' && canStart(user, order, template),
    canSkip:
      operable &&
      stage.status === 'not_started' &&
      stage.seq !== 5 &&
      hasPermission(user, 'stage:skip'),
    canSubmit:
      operable &&
      (stage.status === 'in_progress' || stage.status === 'rework') &&
      canSubmit(user, order, template),
    canReview: operable && stage.status === 'pending_review' && canReview(user, stage, order),
    canConfirm:
      operable && stage.status === 'pending_confirm' && hasPermission(user, 'stage:confirm'),
    canCreateFinding: canRaiseFinding(user, stage, order),
    canResolveFinding: canResolveOnStage(user, order, template),
    canCloseFinding: canRaiseFinding(user, stage, order),
  };
}

type ReviewRow = typeof reviews.$inferSelect;

/** 设计师看到的审核记录：只有结论、原因和给设计师的说明。内部审核说明不显示，客户确认记录不显示 */
function reviewForDesigner(review: ReviewRow) {
  return {
    id: review.id,
    submissionId: review.submissionId,
    reviewType: review.reviewType,
    decision: review.decision,
    reviewerName: review.reviewerName,
    channel: null,
    reasonCategory: review.reasonCategory,
    comment: null,
    designerNote: review.designerNote,
    evidenceFileId: null,
    reviewedAt: review.reviewedAt,
  };
}

/** 审核人看不到客户确认人、渠道、说明和凭证 */
function reviewForReviewer(review: ReviewRow) {
  if (review.reviewType !== 'customer') return review;
  return {
    id: review.id,
    submissionId: review.submissionId,
    reviewType: review.reviewType,
    decision: review.decision,
    reviewerName: null,
    channel: null,
    reasonCategory: null,
    comment: null,
    designerNote: null,
    evidenceFileId: null,
    reviewedAt: review.reviewedAt,
  };
}

export function getStageDetail(db: DbExecutor, user: AuthUser, stageId: number) {
  const { order, stage } = loadStageById(db, user, stageId);
  const template = loadTemplate(db, stage);
  const scope = dataScope(db, user);

  const submissions = db
    .select({
      id: stageSubmissions.id,
      round: stageSubmissions.round,
      submitNote: stageSubmissions.submitNote,
      missingNote: stageSubmissions.missingNote,
      submittedAt: stageSubmissions.submittedAt,
      submittedBy: stageSubmissions.submittedBy,
      submittedByName: users.realName,
    })
    .from(stageSubmissions)
    .leftJoin(users, eq(stageSubmissions.submittedBy, users.id))
    .where(eq(stageSubmissions.orderStageId, stageId))
    .orderBy(desc(stageSubmissions.round))
    .all();

  const reviewRows = db
    .select()
    .from(reviews)
    .where(eq(reviews.orderStageId, stageId))
    .orderBy(asc(reviews.reviewedAt), asc(reviews.id))
    .all();

  const findingRows = db
    .select({
      id: reviewFindings.id,
      submissionId: reviewFindings.submissionId,
      reviewId: reviewFindings.reviewId,
      severity: reviewFindings.severity,
      content: reviewFindings.content,
      visibility: reviewFindings.visibility,
      status: reviewFindings.status,
      resolutionNote: reviewFindings.resolutionNote,
      createdBy: reviewFindings.createdBy,
      createdByName: users.realName,
      createdAt: reviewFindings.createdAt,
      resolvedAt: reviewFindings.resolvedAt,
      closedAt: reviewFindings.closedAt,
    })
    .from(reviewFindings)
    .leftJoin(users, eq(reviewFindings.createdBy, users.id))
    .where(eq(reviewFindings.orderStageId, stageId))
    .orderBy(asc(reviewFindings.id))
    .all();

  const stageFiles = listStageFiles(db, stageId);

  // 设计师只看得到对他可见的意见、审核结论和文件
  const visibleFindings =
    scope === 'designer'
      ? findingRows.filter((finding) => finding.visibility === 'designer')
      : findingRows;
  const visibleReviews =
    scope === 'designer'
      ? reviewRows.filter((review) => review.reviewType === 'internal').map(reviewForDesigner)
      : scope === 'reviewer'
        ? reviewRows.map(reviewForReviewer)
        : reviewRows;
  const visibleFiles =
    scope === 'designer'
      ? designerVisibleFiles(db, stageFiles)
      : scope === 'reviewer'
        ? reviewerVisibleFiles(stageFiles)
        : stageFiles;

  return {
    stage: {
      ...stage,
      code: template.code,
      deliverables: template.deliverables,
      checklist: template.checklist,
    },
    order: {
      id: order.id,
      orderNo: order.orderNo,
      status: order.status,
      currentStageSeq: order.currentStageSeq,
      routingNeedsCustomerConfirm: order.routingNeedsCustomerConfirm,
    },
    submissions,
    reviews: visibleReviews,
    findings: visibleFindings,
    files: visibleFiles,
    permissions: stagePermissions(user, order, stage, template),
  };
}

export function listStages(db: DbExecutor, user: AuthUser, orderId: number) {
  loadOrder(db, user, orderId);
  const stageRows = db
    .select({ id: orderStages.id })
    .from(orderStages)
    .where(eq(orderStages.orderId, orderId))
    .orderBy(asc(orderStages.seq))
    .all();
  return { items: stageRows.map((row) => getStageDetail(db, user, row.id)) };
}

// ---- 变更单 ----

export const changeSchema = z.object({
  type: z.enum(CHANGE_TYPES),
  description: z.string().trim().min(1).max(5000),
  /** 受影响、需要重开的环节序号 */
  stageSeqs: z.array(z.coerce.number().int().positive()).max(5).default([]),
  /** 变更后的承诺交期；不填表示沿用原交期 */
  newPromisedDate: dateStr.nullish(),
  /** 事先上传的附件（新原理图、新要求文件） */
  attachmentFileIds: z.array(z.coerce.number().int().positive()).max(20).optional(),
});

export type ChangeInput = z.infer<typeof changeSchema>;

/** 变更可以重开的环节：已结束，或已过内部审核、正在等客户确认 */
const REOPENABLE_STATUSES: readonly string[] = ['completed', 'skipped', 'pending_confirm'];

/** 变更后的延期提醒：重排后的计划日期晚于承诺交期 */
function scheduleWarning(db: DbExecutor, orderId: number): string | null {
  const order = db
    .select({ promisedDate: orders.promisedDate })
    .from(orders)
    .where(eq(orders.id, orderId))
    .get();
  const stages = db
    .select({
      id: orderStages.id,
      name: orderStages.name,
      status: orderStages.status,
      plannedDate: orderStages.plannedDate,
    })
    .from(orderStages)
    .where(eq(orderStages.orderId, orderId))
    .orderBy(asc(orderStages.seq))
    .all();
  const open = stages.filter((stage) => stage.status !== 'completed' && stage.status !== 'skipped');
  const last = open[open.length - 1];
  if (!order?.promisedDate || !last?.plannedDate || last.plannedDate <= order.promisedDate) {
    return null;
  }
  const no = stages.findIndex((stage) => stage.id === last.id) + 1;
  return `按重排的计划日期，环节 ${no}「${last.name}」的计划日期 ${last.plannedDate} 晚于承诺交期 ${order.promisedDate}`;
}

/**
 * 登记变更：画到一半时原理图或需求变了。管理员登记即生效。
 * 受影响且已结束的环节回到整改中，并挂一条对设计师可见的意见；计划日期从今天起重新排。
 */
export function createChange(
  db: Db,
  actor: AuthUser,
  orderId: number,
  input: ChangeInput,
  meta: RequestMeta,
): { warnings: string[] } {
  const order = loadOrder(db, actor, orderId);
  if (!hasRole(actor, 'admin')) throw forbidden('只有管理员可以登记变更');
  if (order.status !== 'in_progress' && order.status !== 'pending_accept') {
    throw badRequest('只有进行中或待验收的订单可以登记变更；已完成的订单请新建订单并关联');
  }

  const stageRows = db
    .select()
    .from(orderStages)
    .where(eq(orderStages.orderId, orderId))
    .orderBy(asc(orderStages.seq))
    .all();
  const seqs = [...new Set(input.stageSeqs)];
  const affected = seqs.map((seq) => {
    const stage = stageRows.find((row) => row.seq === seq);
    if (!stage) throw badRequest(`环节 ${seq} 不存在`);
    if (!REOPENABLE_STATUSES.includes(stage.status)) {
      throw badRequest(`环节「${stage.name}」当前不能重开`);
    }
    return stage;
  });
  const affectedIds = new Set(affected.map((stage) => stage.id));

  db.transaction((tx) => {
    const last = tx
      .select({ value: sql<number>`coalesce(max(${orderChanges.seq}), 0)` })
      .from(orderChanges)
      .where(eq(orderChanges.orderId, orderId))
      .get();
    const seq = (last?.value ?? 0) + 1;
    const change = tx
      .insert(orderChanges)
      .values({
        orderId,
        seq,
        type: input.type,
        description: input.description,
        previousPromisedDate: order.promisedDate,
        newPromisedDate: input.newPromisedDate ?? null,
        createdBy: actor.id,
      })
      .returning({ id: orderChanges.id })
      .get();

    for (const stage of affected) {
      tx.insert(orderChangeStages)
        .values({ changeId: change.id, orderStageId: stage.id })
        .run();
      // 设计师必须先填写这条意见的整改说明，才能重新提交
      const submission = tx
        .select({ id: stageSubmissions.id })
        .from(stageSubmissions)
        .where(
          and(
            eq(stageSubmissions.orderStageId, stage.id),
            eq(stageSubmissions.round, stage.round),
          ),
        )
        .get();
      tx.insert(reviewFindings)
        .values({
          orderStageId: stage.id,
          submissionId: submission?.id ?? null,
          severity: 'major',
          content: `按变更 #${seq} 调整：${input.description}`,
          visibility: 'designer',
          createdBy: actor.id,
        })
        .run();
      applyTransition(
        tx,
        order,
        stage,
        'rework',
        'reopen',
        actor.id,
        { completedAt: null, customerConfirmedAt: null, skipReason: null },
        `变更 #${seq}：${input.description}`,
      );
    }
    bindChangeAttachments(tx, order.id, input.attachmentFileIds ?? [], change.id);

    // 受影响环节及其后还没完成的环节，计划日期从今天起重新排
    if (affected.length > 0) {
      const firstSeq = Math.min(...seqs);
      const defaultDays = new Map(
        tx
          .select({ id: orderStages.id, days: stageTemplates.defaultDays })
          .from(orderStages)
          .innerJoin(stageTemplates, eq(orderStages.templateId, stageTemplates.id))
          .where(eq(orderStages.orderId, orderId))
          .all()
          .map((row) => [row.id, row.days]),
      );
      let previous = todayStr();
      for (const stage of stageRows) {
        const wasFinished = stage.status === 'completed' || stage.status === 'skipped';
        if (stage.seq < firstSeq || (wasFinished && !affectedIds.has(stage.id))) continue;
        const plannedDate = addDays(previous, defaultDays.get(stage.id) ?? 1);
        tx.update(orderStages)
          .set({ plannedDate })
          .where(eq(orderStages.id, stage.id))
          .run();
        previous = plannedDate;
      }
    }

    if (input.newPromisedDate && input.newPromisedDate !== order.promisedDate) {
      tx.update(orders)
        .set({ promisedDate: input.newPromisedDate })
        .where(eq(orders.id, orderId))
        .run();
      tx.insert(stageHistories)
        .values({
          orderId,
          orderStageId: null,
          fromStatus: order.status,
          toStatus: order.status,
          action: 'change',
          operatorId: actor.id,
          remark: `变更 #${seq}：交期 ${order.promisedDate ?? '未填'} → ${input.newPromisedDate}`,
        })
        .run();
    }

    writeAudit(tx, {
      actorId: actor.id,
      actorName: actor.realName,
      action: 'order.change',
      entityType: 'order',
      entityId: orderId,
      after: {
        seq,
        type: input.type,
        stages: seqs,
        newPromisedDate: input.newPromisedDate ?? null,
      },
      ...meta,
    });
    notify(
      tx,
      [order.pmOwnerId, order.salesOwnerId, order.designerId],
      {
        type: 'order.changed',
        title: `变更 #${seq}：${order.orderNo}`,
        content: input.description,
        linkUrl: `/orders/${order.id}`,
      },
      actor.id,
    );
  });

  const warnings: string[] = [];
  const schedule = scheduleWarning(db, orderId);
  if (schedule) warnings.push(schedule);
  if (affected.length > 0 && !input.newPromisedDate) {
    warnings.push(`未填写新交期，原交期 ${order.promisedDate ?? '未填'} 可能无法保证`);
  }
  return { warnings };
}

export function listChanges(db: DbExecutor, user: AuthUser, orderId: number) {
  loadOrder(db, user, orderId);
  const rows = db
    .select({
      id: orderChanges.id,
      seq: orderChanges.seq,
      type: orderChanges.type,
      description: orderChanges.description,
      previousPromisedDate: orderChanges.previousPromisedDate,
      newPromisedDate: orderChanges.newPromisedDate,
      createdByName: users.realName,
      createdAt: orderChanges.createdAt,
    })
    .from(orderChanges)
    .leftJoin(users, eq(orderChanges.createdBy, users.id))
    .where(eq(orderChanges.orderId, orderId))
    .orderBy(desc(orderChanges.seq))
    .all();

  const items = rows.map((row) => {
    const stages = db
      .select({
        id: orderStages.id,
        seq: orderStages.seq,
        name: orderStages.name,
        status: orderStages.status,
      })
      .from(orderChangeStages)
      .innerJoin(orderStages, eq(orderChangeStages.orderStageId, orderStages.id))
      .where(eq(orderChangeStages.changeId, row.id))
      .orderBy(asc(orderStages.seq))
      .all();
    return {
      ...row,
      stages,
      attachments: listChangeFiles(db, user, row.id),
      // 受影响环节全部再次完成，这次变更才算完成
      open: stages.some((stage) => stage.status !== 'completed'),
    };
  });
  return { items };
}
