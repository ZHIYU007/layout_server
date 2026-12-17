import { rm } from 'node:fs/promises';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { currentUser } from '../../core/auth.js';
import { badRequest, notFound } from '../../core/errors.js';
import { requirePerm } from '../../core/rbac.js';
import type { FileRow } from './service.js';
import {
  copyFileFromOrder,
  deleteFile,
  listOrderFiles,
  loadFile,
  previewTypeOf,
  receiveFile,
  recordFileRead,
  uploadFiles,
  type ReceivedFile,
} from './service.js';

const idParamSchema = z.object({ id: z.coerce.number().int().positive() });

const copySchema = z.object({
  sourceOrderId: z.coerce.number().int().positive(),
  fileId: z.coerce.number().int().positive(),
});

function meta(request: FastifyRequest) {
  return { ip: request.ip, userAgent: request.headers['user-agent'] ?? null };
}

function sendFile(reply: FastifyReply, app: FastifyInstance, file: FileRow, inline: boolean) {
  const type = inline ? previewTypeOf(file) : null;
  if (inline && !type) throw badRequest('该文件类型不支持在线预览');

  reply.header(
    'Content-Disposition',
    `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.originalName)}`,
  );
  // 即使文件内容伪装成 HTML，浏览器也不会当页面执行
  reply.header('X-Content-Type-Options', 'nosniff');
  reply.header('Cache-Control', 'private, no-store');
  reply.header('Content-Length', file.fileSize);
  reply.type(type ?? 'application/octet-stream');
  return reply.send(app.storage.createReadStream(file.storageKey));
}

export async function fileRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    '/orders/:id/files',
    { preHandler: [app.authenticate, requirePerm('file:upload')] },
    async (request, reply) => {
      const { id } = idParamSchema.parse(request.params);
      const actor = currentUser(request);
      if (!request.isMultipart()) throw badRequest('请使用 multipart/form-data 上传');

      const fields: Record<string, string> = {};
      const received: ReceivedFile[] = [];
      try {
        for await (const part of request.parts()) {
          if (part.type === 'file') {
            received.push(await receiveFile(part, app.tempDir));
          } else if (typeof part.value === 'string') {
            fields[part.fieldname] = part.value;
          }
        }

        const created = await uploadFiles(
          app.db,
          app.storage,
          actor,
          id,
          {
            category: fields.category ?? '',
            stageSeq: fields.stageSeq ? Number(fields.stageSeq) : undefined,
          },
          received,
          meta(request),
        );
        reply.status(201);
        return { files: created };
      } finally {
        // 已落盘的文件已被移走，这里清掉的是没被采用的临时文件
        await Promise.all(
          received.map((file) => rm(file.tempPath, { force: true }).catch(() => undefined)),
        );
      }
    },
  );

  app.post(
    '/orders/:id/files/copy',
    { preHandler: [app.authenticate, requirePerm('file:upload')] },
    async (request, reply) => {
      const { id } = idParamSchema.parse(request.params);
      const { sourceOrderId, fileId } = copySchema.parse(request.body);
      const file = await copyFileFromOrder(
        app.db,
        app.storage,
        app.tempDir,
        currentUser(request),
        id,
        sourceOrderId,
        fileId,
        meta(request),
      );
      reply.status(201);
      return { file };
    },
  );

  app.get(
    '/orders/:id/files',
    { preHandler: [app.authenticate, requirePerm('file:download')] },
    async (request) => {
      const { id } = idParamSchema.parse(request.params);
      return listOrderFiles(app.db, currentUser(request), id);
    },
  );

  app.get(
    '/files/:id/download',
    { preHandler: [app.authenticate, requirePerm('file:download')] },
    async (request, reply) => {
      const { id } = idParamSchema.parse(request.params);
      const actor = currentUser(request);
      const { file } = loadFile(app.db, actor, id);
      if (!(await app.storage.exists(file.storageKey))) throw notFound('文件已丢失，请联系管理员');
      recordFileRead(app.db, actor, file, 'file.download', meta(request));
      return sendFile(reply, app, file, false);
    },
  );

  app.get(
    '/files/:id/preview',
    { preHandler: [app.authenticate, requirePerm('file:download')] },
    async (request, reply) => {
      const { id } = idParamSchema.parse(request.params);
      const actor = currentUser(request);
      const { file } = loadFile(app.db, actor, id);
      if (!(await app.storage.exists(file.storageKey))) throw notFound('文件已丢失，请联系管理员');
      recordFileRead(app.db, actor, file, 'file.preview', meta(request));
      return sendFile(reply, app, file, true);
    },
  );

  app.delete(
    '/files/:id',
    { preHandler: [app.authenticate, requirePerm('file:delete')] },
    async (request) => {
      const { id } = idParamSchema.parse(request.params);
      deleteFile(app.db, currentUser(request), id, meta(request));
      return { ok: true };
    },
  );
}
