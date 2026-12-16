import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { currentUser } from '../../core/auth.js';
import { requirePerm } from '../../core/rbac.js';
import {
  assignOrder,
  assignSchema,
  cancelOrder,
  createOrder,
  getOrderDetail,
  getTimeline,
  listOrders,
  orderCreateSchema,
  orderListSchema,
  orderUpdateSchema,
  reasonSchema,
  resumeOrder,
  submitOrder,
  suspendOrder,
  updateOrder,
} from './service.js';

const idParamSchema = z.object({ id: z.coerce.number().int().positive() });

function meta(request: FastifyRequest) {
  return { ip: request.ip, userAgent: request.headers['user-agent'] ?? null };
}

export async function orderRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    '/orders',
    { preHandler: [app.authenticate, requirePerm('order:view')] },
    async (request) => {
      const query = orderListSchema.parse(request.query);
      return listOrders(app.db, currentUser(request), query);
    },
  );

  app.post(
    '/orders',
    { preHandler: [app.authenticate, requirePerm('order:create')] },
    async (request, reply) => {
      const input = orderCreateSchema.parse(request.body);
      const actor = currentUser(request);
      const id = createOrder(app.db, actor, input, meta(request));
      reply.status(201);
      return getOrderDetail(app.db, actor, id);
    },
  );

  app.get(
    '/orders/:id',
    { preHandler: [app.authenticate, requirePerm('order:view')] },
    async (request) => {
      const { id } = idParamSchema.parse(request.params);
      return getOrderDetail(app.db, currentUser(request), id);
    },
  );

  app.put(
    '/orders/:id',
    { preHandler: [app.authenticate, requirePerm('order:edit')] },
    async (request) => {
      const { id } = idParamSchema.parse(request.params);
      const input = orderUpdateSchema.parse(request.body);
      const actor = currentUser(request);
      updateOrder(app.db, actor, id, input, meta(request));
      return getOrderDetail(app.db, actor, id);
    },
  );

  app.post(
    '/orders/:id/submit',
    { preHandler: [app.authenticate, requirePerm('order:edit')] },
    async (request) => {
      const { id } = idParamSchema.parse(request.params);
      const actor = currentUser(request);
      submitOrder(app.db, actor, id, meta(request));
      return getOrderDetail(app.db, actor, id);
    },
  );

  app.post(
    '/orders/:id/assign',
    { preHandler: [app.authenticate, requirePerm('order:assign')] },
    async (request) => {
      const { id } = idParamSchema.parse(request.params);
      const input = assignSchema.parse(request.body);
      const actor = currentUser(request);
      const { warnings } = assignOrder(app.db, actor, id, input, meta(request));
      return { ...getOrderDetail(app.db, actor, id), warnings };
    },
  );

  app.post(
    '/orders/:id/suspend',
    { preHandler: [app.authenticate, requirePerm('order:suspend')] },
    async (request) => {
      const { id } = idParamSchema.parse(request.params);
      const { reason } = reasonSchema.parse(request.body);
      const actor = currentUser(request);
      suspendOrder(app.db, actor, id, reason, meta(request));
      return getOrderDetail(app.db, actor, id);
    },
  );

  app.post(
    '/orders/:id/resume',
    { preHandler: [app.authenticate, requirePerm('order:suspend')] },
    async (request) => {
      const { id } = idParamSchema.parse(request.params);
      const actor = currentUser(request);
      resumeOrder(app.db, actor, id, meta(request));
      return getOrderDetail(app.db, actor, id);
    },
  );

  app.post(
    '/orders/:id/cancel',
    { preHandler: [app.authenticate, requirePerm('order:cancel')] },
    async (request) => {
      const { id } = idParamSchema.parse(request.params);
      const { reason } = reasonSchema.parse(request.body);
      const actor = currentUser(request);
      cancelOrder(app.db, actor, id, reason, meta(request));
      return getOrderDetail(app.db, actor, id);
    },
  );

  app.get(
    '/orders/:id/timeline',
    { preHandler: [app.authenticate, requirePerm('order:view')] },
    async (request) => {
      const { id } = idParamSchema.parse(request.params);
      return getTimeline(app.db, currentUser(request), id);
    },
  );
}
