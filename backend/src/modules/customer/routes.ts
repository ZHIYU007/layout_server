import { and, asc, count, desc, eq, inArray, like, ne, or, type SQL } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { currentUser, type AuthUser } from '../../core/auth.js';
import { writeAudit } from '../../core/audit.js';
import { badRequest, conflict, forbidden, notFound } from '../../core/errors.js';
import { listQuerySchema, offsetOf, paged } from '../../core/pagination.js';
import { requirePerm } from '../../core/rbac.js';
import {
  activeCustomer,
  assertCustomerAccess,
  customerScope,
  isRestrictedSales,
} from '../../core/scope.js';
import { formatCode, nextSequence } from '../../core/sequence.js';
import type { DbExecutor } from '../../db/index.js';
import {
  contacts,
  customerFollowups,
  customers,
  orders,
  users,
} from '../../db/schema/index.js';
import { listOrders, orderListSchema } from '../order/service.js';

const idParamSchema = z.object({ id: z.coerce.number().int().positive() });

const customerBodySchema = z.object({
  name: z.string().trim().min(1).max(200),
  shortName: z.string().trim().max(50).nullish(),
  industry: z.string().trim().max(50).nullish(),
  level: z.enum(['A', 'B', 'C']).nullish(),
  salesOwnerId: z.coerce.number().int().positive().optional(),
  settlementTerms: z.string().trim().max(100).nullish(),
  ndaFlag: z.boolean().optional(),
  status: z.enum(['active', 'inactive']).optional(),
  remark: z.string().nullish(),
});

const customerListSchema = listQuerySchema.extend({
  keyword: z.string().trim().optional(),
  level: z.enum(['A', 'B', 'C']).optional(),
  status: z.enum(['active', 'inactive']).optional(),
  salesOwnerId: z.coerce.number().int().positive().optional(),
});

const contactBodySchema = z.object({
  name: z.string().trim().min(1).max(50),
  title: z.string().trim().max(50).nullish(),
  phone: z.string().trim().max(20).nullish(),
  email: z.string().trim().max(100).nullish(),
  wechat: z.string().trim().max(50).nullish(),
  isPrimary: z.boolean().optional(),
  remark: z.string().nullish(),
});

const followupBodySchema = z.object({
  content: z.string().trim().min(1),
  contactId: z.coerce.number().int().positive().nullish(),
  followedAt: z.coerce.date().optional(),
});

function meta(request: FastifyRequest) {
  return { ip: request.ip, userAgent: request.headers['user-agent'] ?? null };
}

function loadCustomer(db: DbExecutor, user: AuthUser, id: number) {
  const customer = activeCustomer(db, id);
  if (!customer) throw notFound('客户不存在');
  assertCustomerAccess(db, user, customer);
  return customer;
}

function assertActiveUser(db: DbExecutor, userId: number) {
  const owner = db
    .select()
    .from(users)
    .where(and(eq(users.id, userId), eq(users.isDeleted, false), eq(users.status, 'active')))
    .get();
  if (!owner) throw badRequest('指定的销售负责人不存在或已停用');
}

export async function customerRoutes(app: FastifyInstance): Promise<void> {
  // ---- 客户 ----

  app.get(
    '/customers',
    { preHandler: [app.authenticate, requirePerm('customer:view')] },
    async (request) => {
      const query = customerListSchema.parse(request.query);
      const user = currentUser(request);

      const conditions: (SQL | undefined)[] = [
        eq(customers.isDeleted, false),
        customerScope(app.db, user),
      ];
      if (query.level) conditions.push(eq(customers.level, query.level));
      if (query.status) conditions.push(eq(customers.status, query.status));
      if (query.salesOwnerId) conditions.push(eq(customers.salesOwnerId, query.salesOwnerId));
      if (query.keyword) {
        const kw = `%${query.keyword}%`;
        conditions.push(
          or(like(customers.name, kw), like(customers.shortName, kw), like(customers.code, kw)),
        );
      }
      const where = and(...conditions);

      const total =
        app.db.select({ value: count() }).from(customers).where(where).get()?.value ?? 0;
      const rows = app.db
        .select({
          id: customers.id,
          code: customers.code,
          name: customers.name,
          shortName: customers.shortName,
          industry: customers.industry,
          level: customers.level,
          salesOwnerId: customers.salesOwnerId,
          salesOwnerName: users.realName,
          ndaFlag: customers.ndaFlag,
          status: customers.status,
          createdAt: customers.createdAt,
        })
        .from(customers)
        .leftJoin(users, eq(customers.salesOwnerId, users.id))
        .where(where)
        .orderBy(desc(customers.createdAt))
        .limit(query.pageSize)
        .offset(offsetOf(query))
        .all();

      const customerIds = rows.map((row) => row.id);
      const orderCounts = customerIds.length
        ? app.db
            .select({ customerId: orders.customerId, value: count() })
            .from(orders)
            .where(and(eq(orders.isDeleted, false), inArray(orders.customerId, customerIds)))
            .groupBy(orders.customerId)
            .all()
        : [];
      const countByCustomer = new Map(orderCounts.map((row) => [row.customerId, row.value]));

      return paged(
        rows.map((row) => ({ ...row, orderCount: countByCustomer.get(row.id) ?? 0 })),
        total,
        query,
      );
    },
  );

  app.post(
    '/customers',
    { preHandler: [app.authenticate, requirePerm('customer:create')] },
    async (request, reply) => {
      const body = customerBodySchema.parse(request.body);
      const actor = currentUser(request);

      // 销售只能把客户建到自己名下
      const salesOwnerId = isRestrictedSales(app.db, actor)
        ? actor.id
        : (body.salesOwnerId ?? actor.id);
      assertActiveUser(app.db, salesOwnerId);

      const created = app.db.transaction((tx) => {
        const inserted = tx
          .insert(customers)
          .values({
            code: formatCode('C-', nextSequence(tx, 'C'), 4),
            name: body.name,
            shortName: body.shortName ?? null,
            industry: body.industry ?? null,
            level: body.level ?? null,
            salesOwnerId,
            settlementTerms: body.settlementTerms ?? null,
            ndaFlag: body.ndaFlag ?? false,
            status: body.status ?? 'active',
            remark: body.remark ?? null,
            createdBy: actor.id,
          })
          .returning()
          .get();
        writeAudit(tx, {
          actorId: actor.id,
          actorName: actor.realName,
          action: 'customer.create',
          entityType: 'customer',
          entityId: inserted.id,
          after: inserted,
          ...meta(request),
        });
        return inserted;
      });

      reply.status(201);
      return { customer: created };
    },
  );

  app.get(
    '/customers/:id',
    { preHandler: [app.authenticate, requirePerm('customer:view')] },
    async (request) => {
      const { id } = idParamSchema.parse(request.params);
      const user = currentUser(request);
      const customer = loadCustomer(app.db, user, id);

      const owner = app.db
        .select({ id: users.id, realName: users.realName })
        .from(users)
        .where(eq(users.id, customer.salesOwnerId))
        .get();
      const contactRows = app.db
        .select()
        .from(contacts)
        .where(and(eq(contacts.customerId, id), eq(contacts.isDeleted, false)))
        .orderBy(desc(contacts.isPrimary), asc(contacts.id))
        .all();
      const followups = app.db
        .select({
          id: customerFollowups.id,
          content: customerFollowups.content,
          followedAt: customerFollowups.followedAt,
          contactId: customerFollowups.contactId,
          contactName: contacts.name,
          authorName: users.realName,
        })
        .from(customerFollowups)
        .leftJoin(contacts, eq(customerFollowups.contactId, contacts.id))
        .leftJoin(users, eq(customerFollowups.createdBy, users.id))
        .where(eq(customerFollowups.customerId, id))
        .orderBy(desc(customerFollowups.followedAt))
        .limit(50)
        .all();
      const orderCount =
        app.db
          .select({ value: count() })
          .from(orders)
          .where(and(eq(orders.customerId, id), eq(orders.isDeleted, false)))
          .get()?.value ?? 0;

      return {
        customer: { ...customer, salesOwnerName: owner?.realName ?? null },
        contacts: contactRows,
        followups,
        orderCount,
      };
    },
  );

  app.put(
    '/customers/:id',
    { preHandler: [app.authenticate, requirePerm('customer:edit')] },
    async (request) => {
      const { id } = idParamSchema.parse(request.params);
      const body = customerBodySchema.partial().parse(request.body);
      const actor = currentUser(request);
      const existing = loadCustomer(app.db, actor, id);

      const patch: Partial<typeof customers.$inferInsert> = {};
      for (const key of [
        'name',
        'shortName',
        'industry',
        'level',
        'settlementTerms',
        'ndaFlag',
        'status',
        'remark',
      ] as const) {
        if (body[key] !== undefined) {
          (patch as Record<string, unknown>)[key] = body[key] ?? null;
        }
      }
      if (body.salesOwnerId !== undefined) {
        if (isRestrictedSales(app.db, actor)) throw forbidden('销售不能把客户转给他人');
        if (body.salesOwnerId !== existing.salesOwnerId) {
          assertActiveUser(app.db, body.salesOwnerId);
          patch.salesOwnerId = body.salesOwnerId;
        }
      }
      if (Object.keys(patch).length === 0) return { customer: existing };

      const updated = app.db.transaction((tx) => {
        const row = tx.update(customers).set(patch).where(eq(customers.id, id)).returning().get();
        writeAudit(tx, {
          actorId: actor.id,
          actorName: actor.realName,
          action: 'customer.update',
          entityType: 'customer',
          entityId: id,
          before: existing,
          after: row,
          ...meta(request),
        });
        return row;
      });
      return { customer: updated };
    },
  );

  app.delete(
    '/customers/:id',
    { preHandler: [app.authenticate, requirePerm('customer:delete')] },
    async (request) => {
      const { id } = idParamSchema.parse(request.params);
      const actor = currentUser(request);
      const existing = loadCustomer(app.db, actor, id);

      const openOrders =
        app.db
          .select({ value: count() })
          .from(orders)
          .where(
            and(
              eq(orders.customerId, id),
              eq(orders.isDeleted, false),
              ne(orders.status, 'cancelled'),
            ),
          )
          .get()?.value ?? 0;
      if (openOrders > 0) throw conflict('该客户有未结束的订单，不能删除');

      app.db.transaction((tx) => {
        tx.update(customers).set({ isDeleted: true }).where(eq(customers.id, id)).run();
        writeAudit(tx, {
          actorId: actor.id,
          actorName: actor.realName,
          action: 'customer.delete',
          entityType: 'customer',
          entityId: id,
          before: existing,
          ...meta(request),
        });
      });
      return { ok: true };
    },
  );

  // ---- 联系人 ----

  app.get(
    '/customers/:id/contacts',
    { preHandler: [app.authenticate, requirePerm('customer:view')] },
    async (request) => {
      const { id } = idParamSchema.parse(request.params);
      loadCustomer(app.db, currentUser(request), id);
      const rows = app.db
        .select()
        .from(contacts)
        .where(and(eq(contacts.customerId, id), eq(contacts.isDeleted, false)))
        .orderBy(desc(contacts.isPrimary), asc(contacts.id))
        .all();
      return { items: rows };
    },
  );

  app.post(
    '/customers/:id/contacts',
    { preHandler: [app.authenticate, requirePerm('contact:manage')] },
    async (request, reply) => {
      const { id } = idParamSchema.parse(request.params);
      const body = contactBodySchema.parse(request.body);
      const actor = currentUser(request);
      loadCustomer(app.db, actor, id);

      const created = app.db.transaction((tx) => {
        if (body.isPrimary) {
          tx.update(contacts)
            .set({ isPrimary: false })
            .where(eq(contacts.customerId, id))
            .run();
        }
        const inserted = tx
          .insert(contacts)
          .values({
            customerId: id,
            name: body.name,
            title: body.title ?? null,
            phone: body.phone ?? null,
            email: body.email ?? null,
            wechat: body.wechat ?? null,
            isPrimary: body.isPrimary ?? false,
            remark: body.remark ?? null,
          })
          .returning()
          .get();
        writeAudit(tx, {
          actorId: actor.id,
          actorName: actor.realName,
          action: 'contact.create',
          entityType: 'contact',
          entityId: inserted.id,
          after: inserted,
          ...meta(request),
        });
        return inserted;
      });

      reply.status(201);
      return { contact: created };
    },
  );

  app.put(
    '/contacts/:id',
    { preHandler: [app.authenticate, requirePerm('contact:manage')] },
    async (request) => {
      const { id } = idParamSchema.parse(request.params);
      const body = contactBodySchema.partial().parse(request.body);
      const actor = currentUser(request);

      const existing = app.db
        .select()
        .from(contacts)
        .where(and(eq(contacts.id, id), eq(contacts.isDeleted, false)))
        .get();
      if (!existing) throw notFound('联系人不存在');
      loadCustomer(app.db, actor, existing.customerId);

      const patch: Partial<typeof contacts.$inferInsert> = {};
      for (const key of ['name', 'title', 'phone', 'email', 'wechat', 'isPrimary', 'remark'] as const) {
        if (body[key] !== undefined) {
          (patch as Record<string, unknown>)[key] = body[key] ?? null;
        }
      }
      if (Object.keys(patch).length === 0) return { contact: existing };

      const updated = app.db.transaction((tx) => {
        if (body.isPrimary) {
          tx.update(contacts)
            .set({ isPrimary: false })
            .where(eq(contacts.customerId, existing.customerId))
            .run();
        }
        const row = tx.update(contacts).set(patch).where(eq(contacts.id, id)).returning().get();
        writeAudit(tx, {
          actorId: actor.id,
          actorName: actor.realName,
          action: 'contact.update',
          entityType: 'contact',
          entityId: id,
          before: existing,
          after: row,
          ...meta(request),
        });
        return row;
      });
      return { contact: updated };
    },
  );

  app.delete(
    '/contacts/:id',
    { preHandler: [app.authenticate, requirePerm('contact:manage')] },
    async (request) => {
      const { id } = idParamSchema.parse(request.params);
      const actor = currentUser(request);

      const existing = app.db
        .select()
        .from(contacts)
        .where(and(eq(contacts.id, id), eq(contacts.isDeleted, false)))
        .get();
      if (!existing) throw notFound('联系人不存在');
      loadCustomer(app.db, actor, existing.customerId);

      app.db.transaction((tx) => {
        tx.update(contacts).set({ isDeleted: true }).where(eq(contacts.id, id)).run();
        writeAudit(tx, {
          actorId: actor.id,
          actorName: actor.realName,
          action: 'contact.delete',
          entityType: 'contact',
          entityId: id,
          before: existing,
          ...meta(request),
        });
      });
      return { ok: true };
    },
  );

  // ---- 跟进记录 ----

  app.get(
    '/customers/:id/followups',
    { preHandler: [app.authenticate, requirePerm('customer:view')] },
    async (request) => {
      const { id } = idParamSchema.parse(request.params);
      const query = listQuerySchema.parse(request.query);
      loadCustomer(app.db, currentUser(request), id);

      const where = eq(customerFollowups.customerId, id);
      const total =
        app.db.select({ value: count() }).from(customerFollowups).where(where).get()?.value ?? 0;
      const rows = app.db
        .select({
          id: customerFollowups.id,
          content: customerFollowups.content,
          followedAt: customerFollowups.followedAt,
          contactId: customerFollowups.contactId,
          contactName: contacts.name,
          authorName: users.realName,
        })
        .from(customerFollowups)
        .leftJoin(contacts, eq(customerFollowups.contactId, contacts.id))
        .leftJoin(users, eq(customerFollowups.createdBy, users.id))
        .where(where)
        .orderBy(desc(customerFollowups.followedAt))
        .limit(query.pageSize)
        .offset(offsetOf(query))
        .all();
      return paged(rows, total, query);
    },
  );

  app.post(
    '/customers/:id/followups',
    { preHandler: [app.authenticate, requirePerm('followup:manage')] },
    async (request, reply) => {
      const { id } = idParamSchema.parse(request.params);
      const body = followupBodySchema.parse(request.body);
      const actor = currentUser(request);
      loadCustomer(app.db, actor, id);

      if (body.contactId != null) {
        const contact = app.db
          .select()
          .from(contacts)
          .where(and(eq(contacts.id, body.contactId), eq(contacts.customerId, id)))
          .get();
        if (!contact) throw badRequest('联系人不属于该客户');
      }

      const created = app.db.transaction((tx) => {
        const inserted = tx
          .insert(customerFollowups)
          .values({
            customerId: id,
            contactId: body.contactId ?? null,
            content: body.content,
            followedAt: body.followedAt ?? new Date(),
            createdBy: actor.id,
          })
          .returning()
          .get();
        writeAudit(tx, {
          actorId: actor.id,
          actorName: actor.realName,
          action: 'followup.create',
          entityType: 'customer',
          entityId: id,
          after: inserted,
          ...meta(request),
        });
        return inserted;
      });

      reply.status(201);
      return { followup: created };
    },
  );

  // ---- 客户订单历史 ----

  app.get(
    '/customers/:id/orders',
    { preHandler: [app.authenticate, requirePerm('order:view')] },
    async (request) => {
      const { id } = idParamSchema.parse(request.params);
      const user = currentUser(request);
      loadCustomer(app.db, user, id);
      const query = orderListSchema.parse(request.query);
      return listOrders(app.db, user, { ...query, customerId: id });
    },
  );
}
