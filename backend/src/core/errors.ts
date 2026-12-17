import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';

/** 业务异常：带 HTTP 状态码和稳定的错误代码 */
export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const badRequest = (message: string, details?: unknown) =>
  new AppError(400, 'BAD_REQUEST', message, details);
export const unauthorized = (message = '未登录或登录已过期') =>
  new AppError(401, 'UNAUTHORIZED', message);
export const forbidden = (message = '没有权限执行此操作') =>
  new AppError(403, 'FORBIDDEN', message);
export const notFound = (message = '资源不存在') => new AppError(404, 'NOT_FOUND', message);
export const conflict = (message: string) => new AppError(409, 'CONFLICT', message);

export function errorHandler(
  error: FastifyError | Error,
  request: FastifyRequest,
  reply: FastifyReply,
) {
  if (error instanceof AppError) {
    return reply
      .status(error.statusCode)
      .send({ error: { code: error.code, message: error.message, details: error.details } });
  }

  if (error instanceof ZodError) {
    return reply.status(400).send({
      error: { code: 'VALIDATION_ERROR', message: '请求参数有误', details: error.issues },
    });
  }

  // SQLite 唯一键、外键等约束冲突
  const errorCode = 'code' in error && typeof error.code === 'string' ? error.code : '';
  if (errorCode === 'FST_REQ_FILE_TOO_LARGE') {
    return reply
      .status(413)
      .send({ error: { code: 'FILE_TOO_LARGE', message: '文件超过大小限制' } });
  }
  if (errorCode.startsWith('SQLITE_CONSTRAINT')) {
    return reply
      .status(409)
      .send({ error: { code: 'CONSTRAINT_VIOLATION', message: '数据重复或违反约束' } });
  }

  const rawStatus = 'statusCode' in error ? error.statusCode : undefined;
  const statusCode =
    typeof rawStatus === 'number' && rawStatus >= 400 && rawStatus < 500 ? rawStatus : 500;
  const clientError = statusCode < 500;

  if (!clientError) {
    request.log.error(error);
  }
  return reply.status(statusCode).send({
    error: {
      code: clientError ? 'REQUEST_ERROR' : 'INTERNAL_ERROR',
      message: clientError ? error.message : '服务器内部错误',
    },
  });
}
