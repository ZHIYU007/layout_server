import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { currentUser } from '../../core/auth.js';
import { requirePerm } from '../../core/rbac.js';
import { getOrderDetail, reasonSchema } from '../order/service.js';
import {
  changeSchema,
  closeFinding,
  confirmSchema,
  confirmStage,
  createChange,
  createFinding,
  findingInputSchema,
  getStageDetail,
  listChanges,
  listStages,
  resolveFinding,
  resolveSchema,
  reviewSchema,
  reviewStage,
  skipStage,
  startStage,
  submitSchema,
  submitStage,
} from './service.js';

const stageParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
  seq: z.coerce.number().int().min(1).max(5),
});

const idParamSchema = z.object({ id: z.coerce.number().int().positive() });

function meta(request: FastifyRequest) {
  return { ip: request.ip, userAgent: request.headers['user-agent'] ?? null };
}

export async function workflowRoutes(app: FastifyInstance): Promise<void> {
  // ---- 环节 ----

  app.get(
    '/orders/:id/stages',
    { preHandler: [app.authenticate, requirePerm('order:view')] },
    async (request) => {
      const { id } = idParamSchema.parse(request.params);
      return listStages(app.db, currentUser(request), id);
    },
  );

  app.post(
    '/orders/:id/stages/:seq/start',
    { preHandler: [app.authenticate, requirePerm('stage:start')] },
    async (request) => {
      const { id, seq } = stageParamsSchema.parse(request.params);
      const actor = currentUser(request);
      startStage(app.db, actor, id, seq, meta(request));
      return getOrderDetail(app.db, actor, id);
    },
  );

  app.post(
    '/orders/:id/stages/:seq/skip',
    { preHandler: [app.authenticate, requirePerm('stage:skip')] },
    async (request) => {
      const { id, seq } = stageParamsSchema.parse(request.params);
      const { reason } = reasonSchema.parse(request.body);
      const actor = currentUser(request);
      skipStage(app.db, actor, id, seq, reason, meta(request));
      return getOrderDetail(app.db, actor, id);
    },
  );

  app.post(
    '/orders/:id/stages/:seq/submit',
    { preHandler: [app.authenticate, requirePerm('stage:submit')] },
    async (request) => {
      const { id, seq } = stageParamsSchema.parse(request.params);
      const input = submitSchema.parse(request.body ?? {});
      const actor = currentUser(request);
      submitStage(app.db, actor, id, seq, input, meta(request));
      return getOrderDetail(app.db, actor, id);
    },
  );

  app.post(
    '/orders/:id/stages/:seq/review',
    { preHandler: [app.authenticate, requirePerm('stage:review')] },
    async (request) => {
      const { id, seq } = stageParamsSchema.parse(request.params);
      const input = reviewSchema.parse(request.body);
      const actor = currentUser(request);
      reviewStage(app.db, actor, id, seq, input, meta(request));
      return getOrderDetail(app.db, actor, id);
    },
  );

  app.post(
    '/orders/:id/stages/:seq/confirm',
    { preHandler: [app.authenticate, requirePerm('stage:confirm')] },
    async (request) => {
      const { id, seq } = stageParamsSchema.parse(request.params);
      const input = confirmSchema.parse(request.body);
      const actor = currentUser(request);
      confirmStage(app.db, actor, id, seq, input, meta(request));
      return getOrderDetail(app.db, actor, id);
    },
  );

  // ---- 变更单 ----

  app.get(
    '/orders/:id/changes',
    { preHandler: [app.authenticate, requirePerm('order:view')] },
    async (request) => {
      const { id } = idParamSchema.parse(request.params);
      return listChanges(app.db, currentUser(request), id);
    },
  );

  app.post(
    '/orders/:id/changes',
    { preHandler: [app.authenticate] },
    async (request) => {
      const { id } = idParamSchema.parse(request.params);
      const input = changeSchema.parse(request.body);
      const actor = currentUser(request);
      const { warnings } = createChange(app.db, actor, id, input, meta(request));
      return { ...getOrderDetail(app.db, actor, id), warnings };
    },
  );

  // ---- 审核意见 ----

  app.get(
    '/stages/:id/findings',
    { preHandler: [app.authenticate, requirePerm('order:view')] },
    async (request) => {
      const { id } = idParamSchema.parse(request.params);
      const detail = getStageDetail(app.db, currentUser(request), id);
      return { items: detail.findings };
    },
  );

  app.post(
    '/stages/:id/findings',
    { preHandler: [app.authenticate, requirePerm('finding:create')] },
    async (request, reply) => {
      const { id } = idParamSchema.parse(request.params);
      const input = findingInputSchema.parse(request.body);
      const created = createFinding(app.db, currentUser(request), id, input, meta(request));
      reply.status(201);
      return { finding: created };
    },
  );

  app.put(
    '/findings/:id/resolve',
    { preHandler: [app.authenticate, requirePerm('finding:resolve')] },
    async (request) => {
      const { id } = idParamSchema.parse(request.params);
      const { resolutionNote } = resolveSchema.parse(request.body);
      const finding = resolveFinding(app.db, currentUser(request), id, resolutionNote, meta(request));
      return { finding };
    },
  );

  app.put(
    '/findings/:id/close',
    { preHandler: [app.authenticate, requirePerm('finding:close')] },
    async (request) => {
      const { id } = idParamSchema.parse(request.params);
      const finding = closeFinding(app.db, currentUser(request), id, meta(request));
      return { finding };
    },
  );
}
