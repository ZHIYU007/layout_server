import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { createdAtOnly, timestamps } from './_helpers.js';
import { users } from './iam.js';

export const customers = sqliteTable(
  'customers',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    code: text('code', { length: 20 }).notNull().unique(),
    name: text('name', { length: 200 }).notNull(),
    shortName: text('short_name', { length: 50 }),
    industry: text('industry', { length: 50 }),
    level: text('level', { enum: ['A', 'B', 'C'] }),
    salesOwnerId: integer('sales_owner_id')
      .notNull()
      .references(() => users.id),
    settlementTerms: text('settlement_terms', { length: 100 }),
    ndaFlag: integer('nda_flag', { mode: 'boolean' }).notNull().default(false),
    status: text('status', { enum: ['active', 'inactive'] }).notNull().default('active'),
    remark: text('remark'),
    createdBy: integer('created_by').references(() => users.id),
    isDeleted: integer('is_deleted', { mode: 'boolean' }).notNull().default(false),
    ...timestamps(),
  },
  (t) => [
    index('customers_sales_owner_idx').on(t.salesOwnerId),
    index('customers_name_idx').on(t.name),
  ],
);

export const contacts = sqliteTable(
  'contacts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    customerId: integer('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    name: text('name', { length: 50 }).notNull(),
    title: text('title', { length: 50 }),
    phone: text('phone', { length: 20 }),
    email: text('email', { length: 100 }),
    wechat: text('wechat', { length: 50 }),
    isPrimary: integer('is_primary', { mode: 'boolean' }).notNull().default(false),
    remark: text('remark'),
    isDeleted: integer('is_deleted', { mode: 'boolean' }).notNull().default(false),
    ...timestamps(),
  },
  (t) => [index('contacts_customer_idx').on(t.customerId)],
);

export const customerFollowups = sqliteTable(
  'customer_followups',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    customerId: integer('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    contactId: integer('contact_id').references(() => contacts.id, { onDelete: 'set null' }),
    content: text('content').notNull(),
    followedAt: integer('followed_at', { mode: 'timestamp_ms' }).notNull(),
    createdBy: integer('created_by')
      .notNull()
      .references(() => users.id),
    ...createdAtOnly(),
  },
  (t) => [index('customer_followups_customer_idx').on(t.customerId)],
);
