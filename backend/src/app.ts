import { existsSync, readdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { config, getJwtSecret } from './config.js';
import { makeAuthenticate } from './core/auth.js';
import { AppError, errorHandler } from './core/errors.js';
import { LocalStorage } from './core/storage.js';
import { createDatabase, MIGRATIONS_FOLDER } from './db/index.js';
import { seed } from './db/seed.js';
import { authRoutes } from './modules/auth/routes.js';
import { customerRoutes } from './modules/customer/routes.js';
import { fileRoutes } from './modules/file/routes.js';
import { maxUploadBytes } from './modules/file/service.js';
import { iamRoutes } from './modules/iam/routes.js';
import { orderRoutes } from './modules/order/routes.js';
import { vendorRoutes } from './modules/vendor/routes.js';
import { workflowRoutes } from './modules/workflow/routes.js';

export interface BuildAppOptions {
  dbPath?: string;
  /** 文件存储目录。默认取配置里的 FILES_DIR */
  filesDir?: string;
  jwtSecret?: string;
  adminPassword?: string;
  logger?: boolean;
  seed?: boolean;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** 前端构建产物目录：src 与 dist 的上两级都是项目根 */
const FRONTEND_DIST = path.resolve(import.meta.dirname, '../../frontend/dist');

/**
 * 写操作要求带 X-Requested-With 请求头。
 * 浏览器里的表单和跨站请求无法设置自定义请求头，用来防跨站请求伪造。
 */
async function csrfGuard(request: FastifyRequest): Promise<void> {
  if (SAFE_METHODS.has(request.method)) return;
  if (!request.url.startsWith('/api/')) return;
  if (!request.headers['x-requested-with']) {
    throw new AppError(403, 'CSRF_GUARD', '缺少 X-Requested-With 请求头');
  }
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const { db, sqlite } = createDatabase(options.dbPath ?? config.dbPath);
  migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });

  if (options.seed !== false) {
    const result = await seed(db, {
      adminPassword: options.adminPassword ?? config.adminInitPassword,
    });
    if (result.adminPassword) {
      console.log(`已创建管理员账号 admin，初始密码：${result.adminPassword}`);
    }
  }

  const app = Fastify({ logger: options.logger ?? { level: config.logLevel } });
  app.decorate('db', db);

  const filesDir = options.filesDir ?? config.filesDir;
  const tempDir = path.join(path.dirname(filesDir), 'tmp');
  app.decorate('storage', new LocalStorage(filesDir));
  app.decorate('tempDir', tempDir);

  // 上次运行中断时留下的上传临时文件
  if (existsSync(tempDir)) {
    for (const name of readdirSync(tempDir)) {
      if (name.endsWith('.part')) await rm(path.join(tempDir, name), { force: true });
    }
  }

  await app.register(multipart, {
    limits: {
      fileSize: maxUploadBytes(db),
      files: 20,
      fields: 10,
      fieldSize: 64 * 1024,
    },
  });

  await app.register(cookie);
  await app.register(jwt, {
    secret: options.jwtSecret ?? getJwtSecret(),
    cookie: { cookieName: 'oms_token', signed: false },
  });

  app.decorateRequest('authUser', null);
  app.decorate('authenticate', makeAuthenticate(db));
  app.setErrorHandler(errorHandler);
  app.addHook('onRequest', csrfGuard);
  app.addHook('onClose', async () => {
    sqlite.close();
  });

  app.get('/api/health', async () => ({ status: 'ok', time: new Date().toISOString() }));
  await app.register(authRoutes, { prefix: '/api/auth' });
  await app.register(iamRoutes, { prefix: '/api' });
  await app.register(customerRoutes, { prefix: '/api' });
  await app.register(vendorRoutes, { prefix: '/api' });
  await app.register(orderRoutes, { prefix: '/api' });
  await app.register(workflowRoutes, { prefix: '/api' });
  await app.register(fileRoutes, { prefix: '/api' });

  // 前端已构建时由后端一并托管：浏览器访问根路径即可，刷新前端路由也能回到首页
  if (existsSync(FRONTEND_DIST)) {
    await app.register(fastifyStatic, { root: FRONTEND_DIST, prefix: '/' });
    app.setNotFoundHandler((request, reply) => {
      const isPageRequest = request.method === 'GET' || request.method === 'HEAD';
      if (request.url.startsWith('/api/') || !isPageRequest) {
        return reply.status(404).send({ error: { code: 'NOT_FOUND', message: '资源不存在' } });
      }
      return reply.sendFile('index.html');
    });
  }

  return app;
}
