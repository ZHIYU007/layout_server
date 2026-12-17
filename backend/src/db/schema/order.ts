import { index, integer, sqliteTable, text, type AnySQLiteColumn } from 'drizzle-orm/sqlite-core';
import { contacts, customers } from './customer.js';
import { timestamps } from './_helpers.js';
import { users } from './iam.js';

export const ORDER_STATUSES = [
  'draft',
  'pending_assign',
  'in_progress',
  'pending_accept',
  'completed',
  'suspended',
  'cancelled',
] as const;

/** 订单 = 一块板 */
export const orders = sqliteTable(
  'orders',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    orderNo: text('order_no', { length: 32 }).notNull().unique(),
    customerId: integer('customer_id')
      .notNull()
      .references(() => customers.id),
    contactId: integer('contact_id').references(() => contacts.id),

    // 项目与板卡
    projectName: text('project_name', { length: 200 }).notNull(),
    boardName: text('board_name', { length: 200 }).notNull(),
    layerCount: integer('layer_count'),
    boardSize: text('board_size', { length: 50 }),
    componentCount: integer('component_count'),
    netCount: integer('net_count'),
    complexity: text('complexity', { enum: ['low', 'medium', 'high'] }),
    edaTool: text('eda_tool', { length: 50 }),
    designRequirements: text('design_requirements'),
    stackupRequirements: text('stackup_requirements'),

    // 商务。金额以"分"为单位存整数，避免浮点误差
    priority: text('priority', { enum: ['normal', 'urgent'] }).notNull().default('normal'),
    orderAmountCents: integer('order_amount_cents'),
    costAmountCents: integer('cost_amount_cents'),
    paymentStatus: text('payment_status', { enum: ['unpaid', 'partial', 'paid'] })
      .notNull()
      .default('unpaid'),
    promisedDate: text('promised_date'), // YYYY-MM-DD

    // 人员与派单
    salesOwnerId: integer('sales_owner_id')
      .notNull()
      .references(() => users.id),
    pmOwnerId: integer('pm_owner_id').references(() => users.id),
    reviewerId: integer('reviewer_id').references(() => users.id),
    /** 整单一个设计师 */
    designerId: integer('designer_id').references(() => users.id),
    /** 改版订单关联的原订单 */
    relatedOrderId: integer('related_order_id').references((): AnySQLiteColumn => orders.id),

    // 状态
    status: text('status', { enum: ORDER_STATUSES }).notNull().default('draft'),
    currentStageSeq: integer('current_stage_seq'),
    resumeStatus: text('resume_status', { enum: ORDER_STATUSES }),
    suspendReason: text('suspend_reason'),
    cancelReason: text('cancel_reason'),
    routingNeedsCustomerConfirm: integer('routing_needs_customer_confirm', { mode: 'boolean' })
      .notNull()
      .default(false),
    remark: text('remark'),
    createdBy: integer('created_by').references(() => users.id),
    isDeleted: integer('is_deleted', { mode: 'boolean' }).notNull().default(false),
    ...timestamps(),
  },
  (t) => [
    index('orders_customer_idx').on(t.customerId),
    index('orders_status_idx').on(t.status),
    index('orders_promised_date_idx').on(t.promisedDate),
    index('orders_sales_owner_idx').on(t.salesOwnerId),
    index('orders_designer_idx').on(t.designerId),
  ],
);
