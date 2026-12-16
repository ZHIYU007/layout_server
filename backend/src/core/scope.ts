import { and, eq, type SQL } from 'drizzle-orm';
import type { AuthUser } from './auth.js';
import { getConfig } from './config.js';
import { forbidden } from './errors.js';
import type { DbExecutor } from '../db/index.js';
import { customers, orders } from '../db/schema/index.js';

/**
 * 数据范围：销售只能看到自己负责的客户和订单。
 * 配置项 sales_data_scope = own 时生效；改成 all 则销售看全部。
 * 兼有其他角色的用户不受限制。
 */
export function isRestrictedSales(db: DbExecutor, user: AuthUser): boolean {
  const onlySales = user.roles.length > 0 && user.roles.every((role) => role === 'sales');
  if (!onlySales) return false;
  return getConfig(db, 'sales_data_scope', 'own') === 'own';
}

export function customerScope(db: DbExecutor, user: AuthUser): SQL | undefined {
  return isRestrictedSales(db, user) ? eq(customers.salesOwnerId, user.id) : undefined;
}

export function orderScope(db: DbExecutor, user: AuthUser): SQL | undefined {
  return isRestrictedSales(db, user) ? eq(orders.salesOwnerId, user.id) : undefined;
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
  order: { salesOwnerId: number },
): void {
  if (isRestrictedSales(db, user) && order.salesOwnerId !== user.id) {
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
