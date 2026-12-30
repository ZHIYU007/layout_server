import { and, asc, count, desc, eq, gte, inArray, isNotNull, like, lt, lte, ne, notInArray, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { z } from 'zod';
import type { AuthUser } from '../../core/auth.js';
import { writeAudit } from '../../core/audit.js';
import { getConfigInt } from '../../core/config.js';
import { addDays, diffDays, isValidDateStr, maxDate, todayStr } from '../../core/datetime.js';
import { badRequest, forbidden, notFound } from '../../core/errors.js';
import { boolQuery, listQuerySchema, offsetOf, paged } from '../../core/pagination.js';
import { hasPermission, hasRole } from '../../core/rbac.js';
import {
  activeCustomer,
  assertCustomerAccess,
  assertOrderAccess,
  dataScope,
  orderScope,
  type DataScope,
} from '../../core/scope.js';
import { nextSequence } from '../../core/sequence.js';
import type { FileStorage } from '../../core/storage.js';
import type { Db, DbExecutor } from '../../db/index.js';
import {
  contacts,
  customers,
  files,
  notifications,
  ORDER_STATUSES,
  orderChanges,
  orderChangeStages,
  orderStages,
  orders,
  reviewFindings,
  reviews,
  roles,
  stageHistories,
  stageSubmissions,
  stageTemplates,
  userRoles,
  users,
} from '../../db/schema/index.js';

export interface RequestMeta {
  ip?: string | null;
  userAgent?: string | null;
}

export const dateStr = z.string().refine(isValidDateStr, '日期格式应为 YYYY-MM-DD');

const boardFields = {
  projectName: z.string().trim().min(1).max(200),
  boardName: z.string().trim().min(1).max(200),
  layerCount: z.coerce.number().int().min(1).max(100).nullish(),
  boardSize: z.string().trim().max(50).nullish(),
  componentCount: z.coerce.number().int().min(0).nullish(),
  netCount: z.coerce.number().int().min(0).nullish(),
  complexity: z.enum(['low', 'medium', 'high']).nullish(),
  edaTool: z.string().trim().max(50).nullish(),
  designRequirements: z.string().nullish(),
  stackupRequirements: z.string().nullish(),
};

const commercialFields = {
  priority: z.enum(['normal', 'urgent']).optional(),
  orderAmountCents: z.coerce.number().int().min(0).nullish(),
  costAmountCents: z.coerce.number().int().min(0).nullish(),
  paymentStatus: z.enum(['unpaid', 'partial', 'paid']).optional(),
  promisedDate: dateStr.nullish(),
};

export const orderCreateSchema = z.object({
  customerId: z.coerce.number().int().positive(),
  contactId: z.coerce.number().int().positive().nullish(),
  ...boardFields,
  ...commercialFields,
  routingNeedsCustomerConfirm: z.boolean().optional(),
  remark: z.string().nullish(),
  /** 改版订单关联的原订单；创建后不能改 */
  relatedOrderId: z.coerce.number().int().positive().nullish(),
});

/** 订单创建后不能换客户，也不能改关联订单 */
export const orderUpdateSchema = orderCreateSchema
  .omit({ customerId: true, relatedOrderId: true })
  .partial();

export const orderListSchema = listQuerySchema.extend({
  keyword: z.string().trim().optional(),
  status: z.enum(ORDER_STATUSES).optional(),
  stage: z.coerce.number().int().min(1).max(5).optional(),
  customerId: z.coerce.number().int().positive().optional(),
  salesOwnerId: z.coerce.number().int().positive().optional(),
  pmOwnerId: z.coerce.number().int().positive().optional(),
  designerId: z.coerce.number().int().positive().optional(),
  promisedFrom: dateStr.optional(),
  promisedTo: dateStr.optional(),
  overdue: boolQuery.optional(),
  mine: boolQuery.optional(),
  /** 只看有变更还没完成返工的订单 */
  changed: boolQuery.optional(),
  sort: z.enum(['created_desc', 'promised_asc', 'promised_desc']).default('created_desc'),
});

export const assignSchema = z.object({
  designerId: z.coerce.number().int().positive(),
  pmOwnerId: z.coerce.number().int().positive(),
  reviewerId: z.coerce.number().int().positive(),
  /** 环节序号（字符串）到审核人的映射；没给的环节用订单的默认审核人 */
  reviewerIds: z.record(z.string(), z.coerce.number().int().positive()).optional(),
  /** 环节序号（字符串）到计划日期的映射；没给的环节按模板工期自动排 */
  plannedDates: z.record(z.string(), dateStr).optional(),
  routingNeedsCustomerConfirm: z.boolean().optional(),
});

export const reasonSchema = z.object({ reason: z.string().trim().min(1).max(500) });

export type OrderCreateInput = z.infer<typeof orderCreateSchema>;
export type OrderUpdateInput = z.infer<typeof orderUpdateSchema>;
export type OrderListQuery = z.infer<typeof orderListSchema>;
export type AssignInput = z.infer<typeof assignSchema>;

export type OrderWarning = 'overdue' | 'due_soon' | 'ok' | 'none';

const CLOSED_STATUSES: readonly string[] = ['completed', 'cancelled'];

/** 销售自己可改的字段。派单、计划日期、设计成本等只有项目经理和管理员能改。 */
const SALES_EDITABLE_FIELDS = new Set([
  'contactId',
  'projectName',
  'boardName',
  'layerCount',
  'boardSize',
  'componentCount',
  'netCount',
  'complexity',
  'edaTool',
  'designRequirements',
  'stackupRequirements',
  'priority',
  'orderAmountCents',
  'promisedDate',
  'remark',
]);

export function orderWarning(
  db: DbExecutor,
  order: { status: string; promisedDate: string | null },
): OrderWarning {
  if (CLOSED_STATUSES.includes(order.status)) return 'none';
  if (!order.promisedDate) return 'ok';

  const daysLeft = diffDays(order.promisedDate, todayStr());
  if (daysLeft < 0) return 'overdue';
  if (daysLeft <= getConfigInt(db, 'due_soon_days', 2)) return 'due_soon';
  return 'ok';
}

function presentOrder<
  T extends {
    orderAmountCents: number | null;
    costAmountCents: number | null;
    remark: string | null;
    suspendReason: string | null;
    cancelReason: string | null;
  },
>(order: T, user: AuthUser, scope: DataScope) {
  return {
    ...order,
    orderAmountCents: hasPermission(user, 'order:view_amount') ? order.orderAmountCents : null,
    costAmountCents: hasPermission(user, 'order:view_cost') ? order.costAmountCents : null,
    // 设计师看不到订单备注和挂起、取消原因
    remark: scope === 'designer' ? null : order.remark,
    suspendReason: scope === 'designer' ? null : order.suspendReason,
    cancelReason: scope === 'designer' ? null : order.cancelReason,
  };
}

/** 启用中的用户；给了角色代码时，还要求他至少有一个对应的角色 */
function activeUser(db: DbExecutor, userId: number, roleCodes?: string[]) {
  const user = db
    .select()
    .from(users)
    .where(and(eq(users.id, userId), eq(users.isDeleted, false), eq(users.status, 'active')))
    .get();
  if (!user || !roleCodes) return user ?? null;

  const owned = db
    .select({ code: roles.code })
    .from(userRoles)
    .innerJoin(roles, eq(userRoles.roleId, roles.id))
    .where(eq(userRoles.userId, userId))
    .all();
  return owned.some((row) => roleCodes.includes(row.code)) ? user : null;
}

function assertContactOfCustomer(db: DbExecutor, customerId: number, contactId: number) {
  const contact = db
    .select()
    .from(contacts)
    .where(and(eq(contacts.id, contactId), eq(contacts.customerId, customerId)))
    .get();
  if (!contact) throw badRequest('联系人不属于该客户');
}

function writeHistory(
  tx: DbExecutor,
  orderId: number,
  stageId: number | null,
  fromStatus: string | null,
  toStatus: string,
  action: string,
  operatorId: number,
  remark?: string,
) {
  tx.insert(stageHistories)
    .values({
      orderId,
      orderStageId: stageId,
      fromStatus,
      toStatus,
      action,
      operatorId,
      remark: remark ?? null,
    })
    .run();
}

export function loadOrder(db: DbExecutor, user: AuthUser, orderId: number) {
  const order = db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.isDeleted, false)))
    .get();
  if (!order) throw notFound('订单不存在');
  assertOrderAccess(db, user, order);
  return order;
}

/** 有变更还没完成返工：变更影响到的环节里还有没再次完成的 */
const OPEN_CHANGE_SQL = sql`exists (
  select 1 from order_change_stages ocs
  join order_stages os on os.id = ocs.order_stage_id
  join order_changes oc on oc.id = ocs.change_id
  where oc.order_id = ${orders.id} and os.status <> 'completed'
)`;

export function listOrders(db: DbExecutor, user: AuthUser, query: OrderListQuery) {
  const today = todayStr();
  const scope = dataScope(db, user);
  const conditions: (SQL | undefined)[] = [eq(orders.isDeleted, false), orderScope(db, user)];
  // 能进回收站的用户，列表里不显示已取消的订单，它们在回收站里
  if (hasPermission(user, 'order:cancel')) conditions.push(ne(orders.status, 'cancelled'));

  if (query.status) conditions.push(eq(orders.status, query.status));
  if (query.stage) conditions.push(eq(orders.currentStageSeq, query.stage));
  if (query.customerId) conditions.push(eq(orders.customerId, query.customerId));
  if (query.salesOwnerId) conditions.push(eq(orders.salesOwnerId, query.salesOwnerId));
  if (query.pmOwnerId) conditions.push(eq(orders.pmOwnerId, query.pmOwnerId));
  if (query.designerId) conditions.push(eq(orders.designerId, query.designerId));
  if (query.promisedFrom) conditions.push(gte(orders.promisedDate, query.promisedFrom));
  if (query.promisedTo) conditions.push(lte(orders.promisedDate, query.promisedTo));
  if (query.overdue) {
    conditions.push(
      and(lt(orders.promisedDate, today), notInArray(orders.status, ['completed', 'cancelled'])),
    );
  }
  if (query.mine) {
    conditions.push(
      or(
        eq(orders.salesOwnerId, user.id),
        eq(orders.pmOwnerId, user.id),
        eq(orders.reviewerId, user.id),
      ),
    );
  }
  if (query.changed) conditions.push(OPEN_CHANGE_SQL);
  if (query.keyword) {
    const kw = `%${query.keyword}%`;
    conditions.push(
      or(
        like(orders.orderNo, kw),
        like(orders.projectName, kw),
        like(orders.boardName, kw),
        like(customers.name, kw),
      ),
    );
  }
  const where = and(...conditions);

  const total =
    db
      .select({ value: count() })
      .from(orders)
      .leftJoin(customers, eq(orders.customerId, customers.id))
      .where(where)
      .get()?.value ?? 0;

  const salesUser = alias(users, 'sales_user');
  const pmUser = alias(users, 'pm_user');
  const designerUser = alias(users, 'designer_user');
  const orderBy =
    query.sort === 'promised_asc'
      ? asc(orders.promisedDate)
      : query.sort === 'promised_desc'
        ? desc(orders.promisedDate)
        : desc(orders.createdAt);

  const rows = db
    .select({
      id: orders.id,
      orderNo: orders.orderNo,
      projectName: orders.projectName,
      boardName: orders.boardName,
      status: orders.status,
      priority: orders.priority,
      promisedDate: orders.promisedDate,
      orderAmountCents: orders.orderAmountCents,
      currentStageSeq: orders.currentStageSeq,
      // 显示序号：排在当前环节前面的环节数 + 1（库里的 seq 从 2 开始，不能直接显示）
      currentStageNo: sql<number | null>`case when ${orders.currentStageSeq} is null then null else (
        select count(*) + 1 from order_stages earlier
        where earlier.order_id = ${orders.id} and earlier.seq < ${orders.currentStageSeq}
      ) end`,
      stageName: orderStages.name,
      stageStatus: orderStages.status,
      customerName: customers.name,
      salesOwnerName: salesUser.realName,
      pmOwnerName: pmUser.realName,
      designerName: designerUser.realName,
      designerCompany: designerUser.designerCompany,
      openChangeCount: sql<number>`(
        select count(distinct ocs.change_id) from order_change_stages ocs
        join order_stages os on os.id = ocs.order_stage_id
        join order_changes oc on oc.id = ocs.change_id
        where oc.order_id = ${orders.id} and os.status <> 'completed'
      )`,
      createdAt: orders.createdAt,
    })
    .from(orders)
    .leftJoin(customers, eq(orders.customerId, customers.id))
    .leftJoin(
      orderStages,
      and(eq(orderStages.orderId, orders.id), eq(orderStages.seq, orders.currentStageSeq)),
    )
    .leftJoin(salesUser, eq(orders.salesOwnerId, salesUser.id))
    .leftJoin(pmUser, eq(orders.pmOwnerId, pmUser.id))
    .leftJoin(designerUser, eq(orders.designerId, designerUser.id))
    .where(where)
    .orderBy(orderBy, desc(orders.id))
    .limit(query.pageSize)
    .offset(offsetOf(query))
    .all();

  const showAmount = hasPermission(user, 'order:view_amount');
  // 审核人和设计师看不到客户信息；设计师也看不到销售
  const hideCustomer = scope === 'reviewer' || scope === 'designer';
  const items = rows.map((row) => ({
    ...row,
    customerName: hideCustomer ? null : row.customerName,
    salesOwnerName: scope === 'designer' ? null : row.salesOwnerName,
    orderAmountCents: showAmount ? row.orderAmountCents : null,
    warning: orderWarning(db, row),
  }));
  return paged(items, total, query);
}

export function getOrderDetail(db: DbExecutor, user: AuthUser, orderId: number) {
  const order = loadOrder(db, user, orderId);
  const scope = dataScope(db, user);
  // 审核人和设计师看不到客户信息
  const hideCustomer = scope === 'reviewer' || scope === 'designer';

  const customer = hideCustomer
    ? null
    : (db
        .select({
          id: customers.id,
          code: customers.code,
          name: customers.name,
          shortName: customers.shortName,
        })
        .from(customers)
        .where(eq(customers.id, order.customerId))
        .get() ?? null);

  const contact =
    hideCustomer || !order.contactId
      ? null
      : (db.select().from(contacts).where(eq(contacts.id, order.contactId)).get() ?? null);

  const person = (id: number | null) =>
    id
      ? (db
          .select({ id: users.id, realName: users.realName })
          .from(users)
          .where(eq(users.id, id))
          .get() ?? null)
      : null;

  const designer = order.designerId
    ? (db
        .select({
          id: users.id,
          realName: users.realName,
          designerCompany: users.designerCompany,
        })
        .from(users)
        .where(eq(users.id, order.designerId))
        .get() ?? null)
    : null;

  const stages = db
    .select({
      id: orderStages.id,
      seq: orderStages.seq,
      code: stageTemplates.code,
      name: orderStages.name,
      status: orderStages.status,
      round: orderStages.round,
      customerConfirmMode: orderStages.customerConfirmMode,
      plannedDate: orderStages.plannedDate,
      reviewerId: orderStages.reviewerId,
      startedAt: orderStages.startedAt,
      lastSubmittedAt: orderStages.lastSubmittedAt,
      internalReviewedAt: orderStages.internalReviewedAt,
      customerConfirmedAt: orderStages.customerConfirmedAt,
      completedAt: orderStages.completedAt,
      hasOpenIssues: orderStages.hasOpenIssues,
      issueNote: orderStages.issueNote,
      skipReason: orderStages.skipReason,
      deliverables: stageTemplates.deliverables,
      checklist: stageTemplates.checklist,
    })
    .from(orderStages)
    .innerJoin(stageTemplates, eq(orderStages.templateId, stageTemplates.id))
    .where(eq(orderStages.orderId, orderId))
    .orderBy(asc(orderStages.seq))
    .all();

  // 关联订单：本订单改版自哪张订单，以及哪些订单是本订单的改版
  const relatedFields = {
    id: orders.id,
    orderNo: orders.orderNo,
    boardName: orders.boardName,
    salesOwnerId: orders.salesOwnerId,
    reviewerId: orders.reviewerId,
    designerId: orders.designerId,
  };
  const presentRelated = (related: {
    id: number;
    orderNo: string;
    boardName: string;
    salesOwnerId: number;
    reviewerId: number | null;
    designerId: number | null;
  }) => {
    let accessible = true;
    try {
      assertOrderAccess(db, user, related);
    } catch {
      accessible = false;
    }
    return {
      id: related.id,
      orderNo: related.orderNo,
      boardName: related.boardName,
      accessible,
    };
  };
  const relatedOrder = order.relatedOrderId
    ? (db
        .select(relatedFields)
        .from(orders)
        .where(and(eq(orders.id, order.relatedOrderId), eq(orders.isDeleted, false)))
        .get() ?? null)
    : null;
  const relatedFrom = db
    .select(relatedFields)
    .from(orders)
    .where(and(eq(orders.relatedOrderId, order.id), eq(orders.isDeleted, false)))
    .all();

  // 还没完成返工的变更，以及其中没定新交期的数量
  const changeRows = db
    .select({
      changeId: orderChangeStages.changeId,
      newPromisedDate: orderChanges.newPromisedDate,
      status: orderStages.status,
    })
    .from(orderChangeStages)
    .innerJoin(orderChanges, eq(orderChangeStages.changeId, orderChanges.id))
    .innerJoin(orderStages, eq(orderChangeStages.orderStageId, orderStages.id))
    .where(eq(orderChanges.orderId, orderId))
    .all();
  const openChanges = new Map<number, string | null>();
  for (const row of changeRows) {
    if (row.status !== 'completed') openChanges.set(row.changeId, row.newPromisedDate);
  }

  return {
    order: presentOrder(order, user, scope),
    warning: orderWarning(db, order),
    customer,
    contact,
    salesOwner: scope === 'designer' ? null : person(order.salesOwnerId),
    pmOwner: person(order.pmOwnerId),
    reviewer: person(order.reviewerId),
    designer,
    stages,
    relatedOrder: relatedOrder ? presentRelated(relatedOrder) : null,
    relatedFrom: relatedFrom.map(presentRelated),
    openChangeCount: openChanges.size,
    openChangeWithoutNewDate: [...openChanges.values()].filter((date) => date === null).length,
  };
}

export function createOrder(
  db: Db,
  actor: AuthUser,
  input: OrderCreateInput,
  meta: RequestMeta,
): number {
  const customer = activeCustomer(db, input.customerId);
  if (!customer) throw badRequest('客户不存在');
  assertCustomerAccess(db, actor, customer);
  if (input.contactId != null) assertContactOfCustomer(db, customer.id, input.contactId);

  // 关联的原订单必须是同一客户的订单，登记人也要有权限看它
  let relatedOrderId: number | null = null;
  if (input.relatedOrderId != null) {
    const related = db
      .select()
      .from(orders)
      .where(and(eq(orders.id, input.relatedOrderId), eq(orders.isDeleted, false)))
      .get();
    if (!related || related.customerId !== customer.id) {
      throw badRequest('关联订单不存在或不属于该客户');
    }
    assertOrderAccess(db, actor, related);
    relatedOrderId = related.id;
  }

  if (
    (input.orderAmountCents != null || input.paymentStatus !== undefined) &&
    !hasPermission(actor, 'order:view_amount')
  ) {
    throw forbidden('无权填写订单金额');
  }
  if (input.costAmountCents != null && !hasPermission(actor, 'order:view_cost')) {
    throw forbidden('无权填写设计成本');
  }

  const templates = db
    .select()
    .from(stageTemplates)
    .where(eq(stageTemplates.isActive, true))
    .orderBy(asc(stageTemplates.seq))
    .all();
  if (templates.length === 0) throw new Error('缺少环节模板，请先执行种子数据');

  return db.transaction((tx) => {
    const datePart = todayStr().replace(/-/g, '');
    const orderNo = `SO-${datePart}-${String(nextSequence(tx, `SO-${datePart}`)).padStart(3, '0')}`;

    const inserted = tx
      .insert(orders)
      .values({
        orderNo,
        customerId: customer.id,
        contactId: input.contactId ?? null,
        projectName: input.projectName,
        boardName: input.boardName,
        layerCount: input.layerCount ?? null,
        boardSize: input.boardSize ?? null,
        componentCount: input.componentCount ?? null,
        netCount: input.netCount ?? null,
        complexity: input.complexity ?? null,
        edaTool: input.edaTool ?? null,
        designRequirements: input.designRequirements ?? null,
        stackupRequirements: input.stackupRequirements ?? null,
        priority: input.priority ?? 'normal',
        orderAmountCents: input.orderAmountCents ?? null,
        costAmountCents: input.costAmountCents ?? null,
        paymentStatus: input.paymentStatus ?? 'unpaid',
        promisedDate: input.promisedDate ?? null,
        salesOwnerId: customer.salesOwnerId,
        routingNeedsCustomerConfirm: input.routingNeedsCustomerConfirm ?? false,
        remark: input.remark ?? null,
        relatedOrderId,
        status: 'draft',
        createdBy: actor.id,
      })
      .returning({ id: orders.id })
      .get();

    tx.insert(orderStages)
      .values(
        templates.map((template) => ({
          orderId: inserted.id,
          templateId: template.id,
          seq: template.seq,
          name: template.name,
          customerConfirmMode: template.customerConfirmMode,
        })),
      )
      .run();

    writeHistory(tx, inserted.id, null, null, 'draft', 'create', actor.id);
    writeAudit(tx, {
      actorId: actor.id,
      actorName: actor.realName,
      action: 'order.create',
      entityType: 'order',
      entityId: inserted.id,
      after: { orderNo, customerId: customer.id, projectName: input.projectName },
      ...meta,
    });
    return inserted.id;
  });
}

export function updateOrder(
  db: Db,
  actor: AuthUser,
  orderId: number,
  input: OrderUpdateInput,
  meta: RequestMeta,
): void {
  const order = loadOrder(db, actor, orderId);
  if (CLOSED_STATUSES.includes(order.status)) throw badRequest('订单已结束，不能修改');

  const canManage = hasPermission(actor, 'order:assign');
  const patch: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue;

    if (!canManage && !SALES_EDITABLE_FIELDS.has(key)) {
      throw forbidden(`无权修改字段：${key}`);
    }
    if (key === 'costAmountCents' && !hasPermission(actor, 'order:view_cost')) {
      throw forbidden('无权修改设计成本');
    }
    if (
      (key === 'orderAmountCents' || key === 'paymentStatus') &&
      !hasPermission(actor, 'order:view_amount')
    ) {
      throw forbidden('无权修改订单金额');
    }
    if (
      key === 'promisedDate' &&
      !canManage &&
      order.status !== 'draft' &&
      order.status !== 'pending_assign'
    ) {
      throw forbidden('派单后只有项目经理可以修改交期');
    }
    patch[key] = value;
  }

  if (Object.keys(patch).length === 0) return;
  if (patch.contactId != null) assertContactOfCustomer(db, order.customerId, patch.contactId as number);

  db.transaction((tx) => {
    tx.update(orders).set(patch).where(eq(orders.id, orderId)).run();
    writeAudit(tx, {
      actorId: actor.id,
      actorName: actor.realName,
      action: 'order.update',
      entityType: 'order',
      entityId: orderId,
      before: Object.fromEntries(Object.keys(patch).map((key) => [key, order[key as keyof typeof order]])),
      after: patch,
      ...meta,
    });
  });
}

export function submitOrder(db: Db, actor: AuthUser, orderId: number, meta: RequestMeta): void {
  const order = loadOrder(db, actor, orderId);
  if (order.status !== 'draft') throw badRequest('只有草稿状态的订单可以提交');

  db.transaction((tx) => {
    tx.update(orders).set({ status: 'pending_assign' }).where(eq(orders.id, orderId)).run();
    writeHistory(tx, orderId, null, order.status, 'pending_assign', 'submit', actor.id);
    writeAudit(tx, {
      actorId: actor.id,
      actorName: actor.realName,
      action: 'order.submit',
      entityType: 'order',
      entityId: orderId,
      ...meta,
    });
  });
}

/** 没给计划日期的环节按模板工期自动排：第一个环节从当天起算，之后依次顺延 */
function computePlannedDates(
  stages: { id: number; seq: number; defaultDays: number }[],
  provided: Record<string, string> | undefined,
) {
  const start = todayStr();
  let previous = start;
  return stages.map((stage) => {
    const explicit = provided?.[String(stage.seq)];
    let plannedDate: string;
    if (explicit) {
      plannedDate = explicit;
    } else if (stage.seq <= 2) {
      plannedDate = addDays(start, stage.defaultDays);
    } else {
      plannedDate = addDays(previous, stage.defaultDays);
    }
    previous = stage.seq <= 2 ? maxDate(previous, plannedDate) : plannedDate;
    return { id: stage.id, seq: stage.seq, plannedDate };
  });
}

export function assignOrder(
  db: Db,
  actor: AuthUser,
  orderId: number,
  input: AssignInput,
  meta: RequestMeta,
): { warnings: string[] } {
  const order = loadOrder(db, actor, orderId);
  if (order.status !== 'pending_assign' && order.status !== 'in_progress') {
    throw badRequest('当前状态不能派单');
  }

  if (!activeUser(db, input.designerId, ['designer'])) {
    throw badRequest('设计师不存在或已停用');
  }
  if (!activeUser(db, input.pmOwnerId)) throw badRequest('项目经理不存在或已停用');
  if (!activeUser(db, input.reviewerId, ['reviewer', 'admin'])) {
    throw badRequest('审核人不存在或已停用');
  }

  const stages = db
    .select({
      id: orderStages.id,
      seq: orderStages.seq,
      status: orderStages.status,
      defaultDays: stageTemplates.defaultDays,
    })
    .from(orderStages)
    .innerJoin(stageTemplates, eq(orderStages.templateId, stageTemplates.id))
    .where(eq(orderStages.orderId, orderId))
    .orderBy(asc(orderStages.seq))
    .all();

  // 环节可以单独指定审核人；没给的用订单的默认审核人
  const stageReviewerIds = new Map<number, number>();
  for (const [seq, reviewerId] of Object.entries(input.reviewerIds ?? {})) {
    const stage = stages.find((item) => String(item.seq) === seq);
    if (!stage) throw badRequest(`环节 ${seq} 不存在`);
    if (!activeUser(db, reviewerId, ['reviewer', 'admin'])) {
      throw badRequest('审核人不存在或已停用');
    }
    stageReviewerIds.set(stage.id, reviewerId);
  }

  const planned = computePlannedDates(stages, input.plannedDates);
  const firstOpen = stages.find(
    (stage) => stage.status !== 'completed' && stage.status !== 'skipped',
  );
  const currentStageSeq = order.currentStageSeq ?? firstOpen?.seq ?? null;

  const warnings: string[] = [];
  const last = planned[planned.length - 1];
  if (order.promisedDate && last && last.plannedDate > order.promisedDate) {
    warnings.push(
      `环节 ${planned.length} 的计划日期 ${last.plannedDate} 晚于承诺交期 ${order.promisedDate}`,
    );
  }

  db.transaction((tx) => {
    tx.update(orders)
      .set({
        designerId: input.designerId,
        pmOwnerId: input.pmOwnerId,
        reviewerId: input.reviewerId,
        routingNeedsCustomerConfirm:
          input.routingNeedsCustomerConfirm ?? order.routingNeedsCustomerConfirm,
        status: 'in_progress',
        currentStageSeq,
      })
      .where(eq(orders.id, orderId))
      .run();

    for (const item of planned) {
      tx.update(orderStages)
        .set({
          plannedDate: item.plannedDate,
          reviewerId: stageReviewerIds.get(item.id) ?? input.reviewerId,
        })
        .where(eq(orderStages.id, item.id))
        .run();
    }

    writeHistory(tx, orderId, null, order.status, 'in_progress', 'assign', actor.id);
    writeAudit(tx, {
      actorId: actor.id,
      actorName: actor.realName,
      action: 'order.assign',
      entityType: 'order',
      entityId: orderId,
      before: {
        designerId: order.designerId,
        pmOwnerId: order.pmOwnerId,
        reviewerId: order.reviewerId,
      },
      after: {
        designerId: input.designerId,
        pmOwnerId: input.pmOwnerId,
        reviewerId: input.reviewerId,
        stageReviewers: Object.fromEntries(
          stages.map((stage) => [
            stage.seq,
            stageReviewerIds.get(stage.id) ?? input.reviewerId,
          ]),
        ),
        plannedDates: Object.fromEntries(planned.map((item) => [item.seq, item.plannedDate])),
      },
      ...meta,
    });
  });

  return { warnings };
}

export function suspendOrder(
  db: Db,
  actor: AuthUser,
  orderId: number,
  reason: string,
  meta: RequestMeta,
): void {
  const order = loadOrder(db, actor, orderId);
  if (order.status !== 'in_progress' && order.status !== 'pending_accept') {
    throw badRequest('只有进行中或待验收的订单可以挂起');
  }

  db.transaction((tx) => {
    tx.update(orders)
      .set({ status: 'suspended', resumeStatus: order.status, suspendReason: reason })
      .where(eq(orders.id, orderId))
      .run();
    writeHistory(tx, orderId, null, order.status, 'suspended', 'suspend', actor.id, reason);
    writeAudit(tx, {
      actorId: actor.id,
      actorName: actor.realName,
      action: 'order.suspend',
      entityType: 'order',
      entityId: orderId,
      after: { reason },
      ...meta,
    });
  });
}

export function resumeOrder(db: Db, actor: AuthUser, orderId: number, meta: RequestMeta): void {
  const order = loadOrder(db, actor, orderId);
  if (order.status !== 'suspended') throw badRequest('订单未处于挂起状态');
  const resumeStatus = order.resumeStatus ?? 'in_progress';

  db.transaction((tx) => {
    tx.update(orders)
      .set({ status: resumeStatus, resumeStatus: null })
      .where(eq(orders.id, orderId))
      .run();
    writeHistory(tx, orderId, null, 'suspended', resumeStatus, 'resume', actor.id);
    writeAudit(tx, {
      actorId: actor.id,
      actorName: actor.realName,
      action: 'order.resume',
      entityType: 'order',
      entityId: orderId,
      ...meta,
    });
  });
}

export function cancelOrder(
  db: Db,
  actor: AuthUser,
  orderId: number,
  reason: string,
  meta: RequestMeta,
): void {
  const order = loadOrder(db, actor, orderId);
  if (CLOSED_STATUSES.includes(order.status)) throw badRequest('订单已结束');

  // 订单开始后只有管理员能取消
  if (!hasRole(actor, 'admin') && order.status !== 'draft' && order.status !== 'pending_assign') {
    throw forbidden('订单已开始，只有管理员可以取消');
  }

  db.transaction((tx) => {
    // 挂起前的状态留着：取消前是挂起的订单，从回收站恢复时回到挂起
    tx.update(orders)
      .set({ status: 'cancelled', cancelReason: reason })
      .where(eq(orders.id, orderId))
      .run();
    writeHistory(tx, orderId, null, order.status, 'cancelled', 'cancel', actor.id, reason);
    writeAudit(tx, {
      actorId: actor.id,
      actorName: actor.realName,
      action: 'order.cancel',
      entityType: 'order',
      entityId: orderId,
      after: { reason },
      ...meta,
    });
  });
}

export const trashListSchema = listQuerySchema.extend({
  keyword: z.string().trim().optional(),
});

export type TrashListQuery = z.infer<typeof trashListSchema>;

function isOrderStatus(value: string | null | undefined): value is (typeof ORDER_STATUSES)[number] {
  return typeof value === 'string' && (ORDER_STATUSES as readonly string[]).includes(value);
}

/** 回收站：已取消的订单，带上取消原因、取消人和取消时间 */
export function listTrash(db: DbExecutor, user: AuthUser, query: TrashListQuery) {
  const conditions: (SQL | undefined)[] = [
    eq(orders.isDeleted, false),
    eq(orders.status, 'cancelled'),
    orderScope(db, user),
  ];
  if (query.keyword) {
    const kw = `%${query.keyword}%`;
    conditions.push(
      or(
        like(orders.orderNo, kw),
        like(orders.projectName, kw),
        like(orders.boardName, kw),
        like(customers.name, kw),
      ),
    );
  }
  const where = and(...conditions);

  const total =
    db
      .select({ value: count() })
      .from(orders)
      .leftJoin(customers, eq(orders.customerId, customers.id))
      .where(where)
      .get()?.value ?? 0;

  const salesUser = alias(users, 'sales_user');
  const designerUser = alias(users, 'designer_user');
  const rows = db
    .select({
      id: orders.id,
      orderNo: orders.orderNo,
      projectName: orders.projectName,
      boardName: orders.boardName,
      customerName: customers.name,
      salesOwnerName: salesUser.realName,
      designerName: designerUser.realName,
      designerCompany: designerUser.designerCompany,
      cancelReason: orders.cancelReason,
      createdAt: orders.createdAt,
      updatedAt: orders.updatedAt,
      // 最近一次取消在时间轴里的记录
      cancelHistoryId: sql<number | null>`(
        select sh.id from stage_histories sh
        where sh.order_id = ${orders.id} and sh.action = 'cancel'
        order by sh.id desc limit 1
      )`,
    })
    .from(orders)
    .leftJoin(customers, eq(orders.customerId, customers.id))
    .leftJoin(salesUser, eq(orders.salesOwnerId, salesUser.id))
    .leftJoin(designerUser, eq(orders.designerId, designerUser.id))
    .where(where)
    .orderBy(desc(orders.updatedAt), desc(orders.id))
    .limit(query.pageSize)
    .offset(offsetOf(query))
    .all();

  const historyIds = rows
    .map((row) => row.cancelHistoryId)
    .filter((id): id is number => id !== null);
  const cancels = historyIds.length
    ? db
        .select({
          id: stageHistories.id,
          createdAt: stageHistories.createdAt,
          operatorName: users.realName,
        })
        .from(stageHistories)
        .leftJoin(users, eq(stageHistories.operatorId, users.id))
        .where(inArray(stageHistories.id, historyIds))
        .all()
    : [];
  const cancelById = new Map(cancels.map((row) => [row.id, row]));

  const items = rows.map(({ cancelHistoryId, updatedAt, ...row }) => {
    const cancel = cancelHistoryId !== null ? cancelById.get(cancelHistoryId) : undefined;
    return {
      ...row,
      cancelledAt: cancel?.createdAt ?? updatedAt,
      cancelledByName: cancel?.operatorName ?? null,
    };
  });
  return paged(items, total, query);
}

/** 从回收站恢复：回到取消前的状态，环节记录原样保留 */
export function restoreOrder(db: Db, actor: AuthUser, orderId: number, meta: RequestMeta): void {
  const order = loadOrder(db, actor, orderId);
  if (order.status !== 'cancelled') throw badRequest('只有已取消的订单可以恢复');

  const lastCancel = db
    .select({ fromStatus: stageHistories.fromStatus })
    .from(stageHistories)
    .where(and(eq(stageHistories.orderId, orderId), eq(stageHistories.action, 'cancel')))
    .orderBy(desc(stageHistories.id))
    .get();
  const previous = lastCancel?.fromStatus;
  if (!isOrderStatus(previous) || CLOSED_STATUSES.includes(previous)) {
    throw badRequest('找不到取消前的状态，无法恢复');
  }

  // 与取消的规则一致：订单开始后只有管理员能恢复
  if (!hasRole(actor, 'admin') && previous !== 'draft' && previous !== 'pending_assign') {
    throw forbidden('订单已开始，只有管理员可以恢复');
  }

  // 取消前是挂起的，回到挂起，并找回挂起前的状态
  let resumeStatus: (typeof ORDER_STATUSES)[number] | null = null;
  if (previous === 'suspended') {
    const lastSuspend = db
      .select({ fromStatus: stageHistories.fromStatus })
      .from(stageHistories)
      .where(and(eq(stageHistories.orderId, orderId), eq(stageHistories.action, 'suspend')))
      .orderBy(desc(stageHistories.id))
      .get();
    const beforeSuspend = lastSuspend?.fromStatus;
    resumeStatus = isOrderStatus(order.resumeStatus)
      ? order.resumeStatus
      : isOrderStatus(beforeSuspend)
        ? beforeSuspend
        : 'in_progress';
  }

  db.transaction((tx) => {
    tx.update(orders)
      .set({ status: previous, cancelReason: null, resumeStatus })
      .where(eq(orders.id, orderId))
      .run();
    writeHistory(tx, orderId, null, 'cancelled', previous, 'restore', actor.id);
    writeAudit(tx, {
      actorId: actor.id,
      actorName: actor.realName,
      action: 'order.restore',
      entityType: 'order',
      entityId: orderId,
      before: { status: 'cancelled', cancelReason: order.cancelReason },
      after: { status: previous },
      ...meta,
    });
  });
}

export interface PurgeResult {
  /** 订单下的文件数 */
  fileCount: number;
  /** 物理文件没能删掉的数量 */
  failedFiles: number;
}

/**
 * 彻底删除回收站里的订单：环节、提交、审核、意见、变更、文件记录和时间轴一并删除，
 * 物理文件在事务提交后删除。被改版订单关联的订单不能删。
 */
export async function purgeOrder(
  db: Db,
  storage: FileStorage,
  actor: AuthUser,
  orderId: number,
  meta: RequestMeta,
): Promise<PurgeResult> {
  const order = loadOrder(db, actor, orderId);
  if (order.status !== 'cancelled') throw badRequest('只有回收站里已取消的订单可以彻底删除');

  const related = db
    .select({ orderNo: orders.orderNo })
    .from(orders)
    .where(and(eq(orders.relatedOrderId, orderId), eq(orders.isDeleted, false)))
    .all();
  if (related.length > 0) {
    throw badRequest(
      `改版订单 ${related.map((row) => row.orderNo).join('、')} 关联了这张订单，不能彻底删除`,
    );
  }

  const stageIds = db
    .select({ id: orderStages.id })
    .from(orderStages)
    .where(eq(orderStages.orderId, orderId))
    .all()
    .map((row) => row.id);
  const changeIds = db
    .select({ id: orderChanges.id })
    .from(orderChanges)
    .where(eq(orderChanges.orderId, orderId))
    .all()
    .map((row) => row.id);
  const fileKeys = db
    .select({ storageKey: files.storageKey })
    .from(files)
    .where(eq(files.orderId, orderId))
    .all()
    .map((row) => row.storageKey);

  db.transaction((tx) => {
    // 从最外层的关联表开始逐层删除，不依赖外键的级联
    if (changeIds.length > 0) {
      tx.delete(orderChangeStages).where(inArray(orderChangeStages.changeId, changeIds)).run();
    }
    if (stageIds.length > 0) {
      tx.delete(orderChangeStages).where(inArray(orderChangeStages.orderStageId, stageIds)).run();
    }
    tx.delete(files).where(eq(files.orderId, orderId)).run();
    if (stageIds.length > 0) {
      tx.delete(reviewFindings).where(inArray(reviewFindings.orderStageId, stageIds)).run();
      tx.delete(reviews).where(inArray(reviews.orderStageId, stageIds)).run();
      tx.delete(stageSubmissions).where(inArray(stageSubmissions.orderStageId, stageIds)).run();
    }
    tx.delete(orderChanges).where(eq(orderChanges.orderId, orderId)).run();
    tx.delete(stageHistories).where(eq(stageHistories.orderId, orderId)).run();
    // 指向这张订单的站内消息已经没有意义
    tx.delete(notifications).where(eq(notifications.linkUrl, `/orders/${orderId}`)).run();
    tx.delete(orderStages).where(eq(orderStages.orderId, orderId)).run();
    tx.delete(orders).where(eq(orders.id, orderId)).run();

    writeAudit(tx, {
      actorId: actor.id,
      actorName: actor.realName,
      action: 'order.purge',
      entityType: 'order',
      entityId: orderId,
      before: {
        orderNo: order.orderNo,
        customerId: order.customerId,
        projectName: order.projectName,
        boardName: order.boardName,
        status: order.status,
        cancelReason: order.cancelReason,
        stageCount: stageIds.length,
        changeCount: changeIds.length,
        fileCount: fileKeys.length,
      },
      ...meta,
    });
  });

  // 记录已删，再删物理文件：这一步失败只会留下无主的文件，不会让数据不一致
  let failedFiles = 0;
  for (const key of fileKeys) {
    try {
      await storage.remove(key);
    } catch {
      failedFiles += 1;
    }
  }
  try {
    await storage.removeTree(`orders/${order.orderNo}`);
  } catch {
    failedFiles += 1;
  }
  return { fileCount: fileKeys.length, failedFiles };
}

export function getTimeline(db: DbExecutor, user: AuthUser, orderId: number) {
  loadOrder(db, user, orderId);
  const conditions: (SQL | undefined)[] = [eq(stageHistories.orderId, orderId)];
  // 设计师只看环节的事件，不看订单级的派单、挂起、取消
  if (dataScope(db, user) === 'designer') {
    conditions.push(isNotNull(stageHistories.orderStageId));
  }
  const rows = db
    .select({
      id: stageHistories.id,
      createdAt: stageHistories.createdAt,
      action: stageHistories.action,
      fromStatus: stageHistories.fromStatus,
      toStatus: stageHistories.toStatus,
      remark: stageHistories.remark,
      stageSeq: orderStages.seq,
      stageName: orderStages.name,
      operatorName: users.realName,
    })
    .from(stageHistories)
    .leftJoin(orderStages, eq(stageHistories.orderStageId, orderStages.id))
    .leftJoin(users, eq(stageHistories.operatorId, users.id))
    .where(and(...conditions))
    .orderBy(desc(stageHistories.createdAt), desc(stageHistories.id))
    .limit(200)
    .all();
  return { items: rows };
}
