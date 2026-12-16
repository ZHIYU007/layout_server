import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { timestamps } from './_helpers.js';

/** 设计公司（供应商）。第一期只是档案，不登录系统。 */
export const vendors = sqliteTable('vendors', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code', { length: 20 }).notNull().unique(),
  name: text('name', { length: 200 }).notNull(),
  contactName: text('contact_name', { length: 50 }),
  contactPhone: text('contact_phone', { length: 20 }),
  contactEmail: text('contact_email', { length: 100 }),
  capabilities: text('capabilities'),
  status: text('status', { enum: ['active', 'inactive'] }).notNull().default('active'),
  remark: text('remark'),
  isDeleted: integer('is_deleted', { mode: 'boolean' }).notNull().default(false),
  ...timestamps(),
});
