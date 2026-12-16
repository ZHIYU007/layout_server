import { and, asc, count, eq, inArray, like, or, type SQL } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { currentUser } from '../../core/auth.js';
import { writeAudit } from '../../core/audit.js';
import { notFound } from '../../core/errors.js';
import { listQuerySchema, offsetOf, paged } from '../../core/pagination.js';
import { requirePerm } from '../../core/rbac.js';
import { formatCode, nextSequence } from '../../core/sequence.js';
import { orders, vendors } from '../../db/schema/index.js';

const idParamSchema = z.object({ id: z.coerce.number().int().positive() });

const vendorBodySchema = z.object({
  name: z.string().trim().min(1).max(200),
  contactName: z.string().trim().max(50).nullish(),
  contactPhone: z.string().trim().max(20).nullish(),
  contactEmail: z.string().trim().max(100).nullish(),
  capabilities: z.string().nullish(),
  status: z.enum(['active', 'inactive']).optional(),
  remark: z.string().nullish(),
});

const vendorListSchema = listQuerySchema.extend({
  keyword: z.string().trim().optional(),
  status: z.enum(['active', 'inactive']).optional(),
});

function meta(request: FastifyRequest) {
  return { ip: request.ip, userAgent: request.headers['user-agent'] ?? null };
}

export async function vendorRoutes(app: FastifyInstance): Promise<void> {
  app.get('/vendors', { preHandler: [app.authenticate, requirePerm('vendor:view')] }, async (request) => {
    const query = vendorListSchema.parse(request.query);
    const conditions: (SQL | undefined)[] = [eq(vendors.isDeleted, false)];
    if (query.status) conditions.push(eq(vendors.status, query.status));
    if (query.keyword) {
      conditions.push(
        or(
          like(vendors.name, `%${query.keyword}%`),
          like(vendors.code, `%${query.keyword}%`),
          like(vendors.contactName, `%${query.keyword}%`),
        ),
      );
    }
    const where = and(...conditions);

    const total = app.db.select({ value: count() }).from(vendors).where(where).get()?.value ?? 0;
    const rows = app.db
      .select()
      .from(vendors)
      .where(where)
      .orderBy(asc(vendors.id))
      .limit(query.pageSize)
      .offset(offsetOf(query))
      .all();

    // 在手订单数：未完成、未取消
    const vendorIds = rows.map((row) => row.id);
    const activeCounts = vendorIds.length
      ? app.db
          .select({ vendorId: orders.vendorId, value: count() })
          .from(orders)
          .where(
            and(
              inArray(orders.vendorId, vendorIds),
              eq(orders.isDeleted, false),
              inArray(orders.status, ['in_progress', 'pending_accept']),
            ),
          )
          .groupBy(orders.vendorId)
          .all()
      : [];
    const countByVendor = new Map(activeCounts.map((row) => [row.vendorId, row.value]));

    return paged(
      rows.map((row) => ({ ...row, activeOrderCount: countByVendor.get(row.id) ?? 0 })),
      total,
      query,
    );
  });

  app.post(
    '/vendors',
    { preHandler: [app.authenticate, requirePerm('vendor:manage')] },
    async (request, reply) => {
      const body = vendorBodySchema.parse(request.body);
      const actor = currentUser(request);

      const created = app.db.transaction((tx) => {
        const inserted = tx
          .insert(vendors)
          .values({
            code: formatCode('V-', nextSequence(tx, 'V'), 3),
            name: body.name,
            contactName: body.contactName ?? null,
            contactPhone: body.contactPhone ?? null,
            contactEmail: body.contactEmail ?? null,
            capabilities: body.capabilities ?? null,
            status: body.status ?? 'active',
            remark: body.remark ?? null,
          })
          .returning()
          .get();
        writeAudit(tx, {
          actorId: actor.id,
          actorName: actor.realName,
          action: 'vendor.create',
          entityType: 'vendor',
          entityId: inserted.id,
          after: inserted,
          ...meta(request),
        });
        return inserted;
      });

      reply.status(201);
      return { vendor: created };
    },
  );

  app.put(
    '/vendors/:id',
    { preHandler: [app.authenticate, requirePerm('vendor:manage')] },
    async (request) => {
      const { id } = idParamSchema.parse(request.params);
      const body = vendorBodySchema.partial().parse(request.body);
      const actor = currentUser(request);

      const existing = app.db
        .select()
        .from(vendors)
        .where(and(eq(vendors.id, id), eq(vendors.isDeleted, false)))
        .get();
      if (!existing) throw notFound('设计公司不存在');

      const patch: Partial<typeof vendors.$inferInsert> = {};
      for (const key of [
        'name',
        'contactName',
        'contactPhone',
        'contactEmail',
        'capabilities',
        'status',
        'remark',
      ] as const) {
        if (body[key] !== undefined) {
          (patch as Record<string, unknown>)[key] = body[key] ?? null;
        }
      }
      if (Object.keys(patch).length === 0) return { vendor: existing };

      const updated = app.db.transaction((tx) => {
        const row = tx.update(vendors).set(patch).where(eq(vendors.id, id)).returning().get();
        writeAudit(tx, {
          actorId: actor.id,
          actorName: actor.realName,
          action: 'vendor.update',
          entityType: 'vendor',
          entityId: id,
          before: existing,
          after: row,
          ...meta(request),
        });
        return row;
      });
      return { vendor: updated };
    },
  );
}
