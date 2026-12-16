import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { config, getJwtSecret } from './config.js';
import { makeAuthenticate } from './core/auth.js';
import { AppError, errorHandler } from './core/errors.js';
import { createDatabase, MIGRATIONS_FOLDER } from './db/index.js';
import { seed } from './db/seed.js';
import { authRoutes } from './modules/auth/routes.js';
import { customerRoutes } from './modules/customer/routes.js';
import { iamRoutes } from './modules/iam/routes.js';
import { orderRoutes } from './modules/order/routes.js';
import { vendorRoutes } from './modules/vendor/routes.js';
import { workflowRoutes } from './modules/workflow/routes.js';

export interface BuildAppOptions {
  dbPath?: string;
  jwtSecret?: string;
  adminPassword?: string;
  logger?: boolean;
  seed?: boolean;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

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

  return app;
}
