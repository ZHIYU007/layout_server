import { and, eq, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from './auth.js';
import { getConfig } from './config.js';
import { forbidden } from './errors.js';
import type { DbExecutor } from '../db/index.js';
import { customers, orders, orderStages } from '../db/schema/index.js';

/**
 * 用户的数据范围：
 * - sales：本人负责的客户和订单（配置项 sales_data_scope = own 时）
 * - reviewer：有环节指派给自己的订单
 * - designer：分配给自己的订单
 * - all：其余情况（管理员，或兼有多个角色的用户）
 */
export type DataScope = 'all' | 'sales' | 'reviewer' | 'designer';

export function dataScope(db: DbExecutor, user: AuthUser): DataScope {
  const roles = user.roles;
  if (roles.length === 0 || roles.includes('admin')) return 'all';
  if (roles.every((role) => role === 'sales')) {
    return getConfig(db, 'sales_data_scope', 'own') === 'own' ? 'sales' : 'all';
  }
  if (roles.every((role) => role === 'reviewer')) return 'reviewer';
  if (roles.every((role) => role === 'designer')) return 'designer';
  return 'all';
}

export function isRestrictedSales(db: DbExecutor, user: AuthUser): boolean {
  return dataScope(db, user) === 'sales';
}

export function customerScope(db: DbExecutor, user: AuthUser): SQL | undefined {
  return isRestrictedSales(db, user) ? eq(customers.salesOwnerId, user.id) : undefined;
}

/** 审核人的范围：订单里只要有一个环节指派给他，整张订单都看得到（上下游） */
const assignedToReviewer = (userId: number) =>
  sql`exists (
    select 1 from order_stages os
    where os.order_id = ${orders.id}
      and (os.reviewer_id = ${userId} or (os.reviewer_id is null and ${orders.reviewerId} = ${userId}))
  )`;

export function orderScope(db: DbExecutor, user: AuthUser): SQL | undefined {
  switch (dataScope(db, user)) {
    case 'sales':
      return eq(orders.salesOwnerId, user.id);
    case 'designer':
      return eq(orders.designerId, user.id);
    case 'reviewer':
      return assignedToReviewer(user.id);
    default:
      return undefined;
  }
}

/** 订单里是否有环节指派给该审核人。环节没有单独指定审核人时，看订单的默认审核人 */
export function hasAssignedStage(
  db: DbExecutor,
  order: { id: number; reviewerId: number | null },
  userId: number,
): boolean {
  const row = db
    .select({ id: orderStages.id })
    .from(orderStages)
    .where(
      and(
        eq(orderStages.orderId, order.id),
        or(
          eq(orderStages.reviewerId, userId),
          and(isNull(orderStages.reviewerId), sql`${order.reviewerId} = ${userId}`),
        ),
      ),
    )
    .get();
  return row !== undefined;
}

export function assertCustomerAccess(
  db: DbExecutor,
  user: AuthUser,
  customer: { salesOwnerId: number },
): void {
  if (isRestrictedSales(db, user) && customer.salesOwnerId !== user.id) {
    throw forbidden('无权访问该客户');
  }
}

export function assertOrderAccess(
  db: DbExecutor,
  user: AuthUser,
  order: { id: number; salesOwnerId: number; reviewerId: number | null; designerId: number | null },
): void {
  const scope = dataScope(db, user);
  if (scope === 'sales' && order.salesOwnerId !== user.id) {
    throw forbidden('无权访问该订单');
  }
  if (scope === 'designer' && order.designerId !== user.id) {
    throw forbidden('无权访问该订单');
  }
  if (scope === 'reviewer' && !hasAssignedStage(db, order, user.id)) {
    throw forbidden('无权访问该订单');
  }
}

export function activeCustomer(db: DbExecutor, customerId: number) {
  return db
    .select()
    .from(customers)
    .where(and(eq(customers.id, customerId), eq(customers.isDeleted, false)))
    .get();
}
