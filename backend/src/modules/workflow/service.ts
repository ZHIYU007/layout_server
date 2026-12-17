import { and, asc, count, desc, eq, lt, notInArray } from 'drizzle-orm';
import { z } from 'zod';
import type { AuthUser } from '../../core/auth.js';
import { writeAudit } from '../../core/audit.js';
import { badRequest, conflict, forbidden, notFound } from '../../core/errors.js';
import { notify } from '../../core/notify.js';
import { hasPermission, hasRole } from '../../core/rbac.js';
import type { Db, DbExecutor } from '../../db/index.js';
import {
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
import { loadOrder, type RequestMeta } from '../order/service.js';
import {
  bindAttachments,
  bindEvidence,
  bindStageFiles,
  listStageFiles,
  loadEvidenceFile,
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
  visibility: z.enum(['internal', 'customer', 'vendor']).optional(),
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

/** 管理员可提交任何环节；销售只能提交模板允许销售的环节（环节 ①） */
function canSubmit(user: AuthUser, template: TemplateRow): boolean {
  if (!hasPermission(user, 'stage:submit')) return false;
  if (hasRole(user, 'admin')) return true;
  return template.submitRole === 'sales' && hasRole(user, 'sales');
}

/** 审核人必须是该环节指定的人，管理员可以代审 */
function canReview(user: AuthUser, stage: StageRow, order: OrderRow): boolean {
  if (!hasPermission(user, 'stage:review')) return false;
  if (hasRole(user, 'admin')) return true;
  const reviewerId = stage.reviewerId ?? order.reviewerId;
  return reviewerId !== null && reviewerId === user.id;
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

function stageLabel(order: OrderRow, stage: StageRow): string {
  return `${order.orderNo} 环节 ${stage.seq}「${stage.name}」`;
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

  // ①② 可同时进行；③ 及之后要求前面的环节都已完成或跳过
  if (stage.seq >= 3) {
    const blockers = db
      .select({ name: orderStages.name })
      .from(orderStages)
      .where(
        and(
          eq(orderStages.orderId, order.id),
          lt(orderStages.seq, stage.seq),
          notInArray(orderStages.status, ['completed', 'skipped']),
        ),
      )
      .all();
    if (blockers.length > 0) {
      throw badRequest(`前置环节未完成：${blockers.map((blocker) => blocker.name).join('、')}`);
    }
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
  if (!canSubmit(actor, template)) throw forbidden('无权提交该环节');

  // 整改后重新提交：每条意见都要先填写整改说明
  if (stage.status === 'rework') {
    const open =
      db
        .select({ value: count() })
        .from(reviewFindings)
        .where(
          and(eq(reviewFindings.orderStageId, stage.id), eq(reviewFindings.status, 'open')),
        )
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
        title: `待审核：${stageLabel(order, stage)}`,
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

  const existing = db
    .select({
      id: reviewFindings.id,
      severity: reviewFindings.severity,
      status: reviewFindings.status,
    })
    .from(reviewFindings)
    .where(eq(reviewFindings.orderStageId, stage.id))
    .all();

  if (approve) {
    const blocking = existing.filter(
      (finding) =>
        finding.status !== 'closed' &&
        (finding.severity === 'critical' || finding.severity === 'major'),
    );
    if (blocking.length > 0) {
      throw badRequest(`还有 ${blocking.length} 条严重或致命意见未关闭，不能通过`);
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
          visibility: finding.visibility ?? 'internal',
          createdBy: actor.id,
        })
        .returning({ id: reviewFindings.id })
        .get();
      bindAttachments(tx, order.id, finding.attachmentFileIds ?? [], created.id, review.id);
    }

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
    notify(
      tx,
      [order.pmOwnerId, submission.submittedBy],
      {
        type: approve ? 'stage.approved' : 'stage.rejected',
        title: `${approve ? '审核通过' : '审核退回'}：${stageLabel(order, stage)}`,
        content: input.comment ?? undefined,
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
        title: `客户${confirmed ? '确认' : '退回'}：${stageLabel(order, stage)}`,
        content: input.comment ?? undefined,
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

  return db.transaction((tx) => {
    const created = tx
      .insert(reviewFindings)
      .values({
        orderStageId: stage.id,
        severity: input.severity,
        content: input.content,
        visibility: input.visibility ?? 'internal',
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
    canStart: operable && stage.status === 'not_started' && hasPermission(user, 'stage:start'),
    canSkip:
      operable &&
      stage.status === 'not_started' &&
      stage.seq !== 5 &&
      hasPermission(user, 'stage:skip'),
    canSubmit:
      operable &&
      (stage.status === 'in_progress' || stage.status === 'rework') &&
      canSubmit(user, template),
    canReview: operable && stage.status === 'pending_review' && canReview(user, stage, order),
    canConfirm:
      operable && stage.status === 'pending_confirm' && hasPermission(user, 'stage:confirm'),
    canCreateFinding: hasPermission(user, 'finding:create'),
    canResolveFinding: hasPermission(user, 'finding:resolve'),
    canCloseFinding: hasPermission(user, 'finding:close'),
  };
}

export function getStageDetail(db: DbExecutor, user: AuthUser, stageId: number) {
  const { order, stage } = loadStageById(db, user, stageId);
  const template = loadTemplate(db, stage);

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
    reviews: reviewRows,
    findings: findingRows,
    files: listStageFiles(db, stageId),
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
