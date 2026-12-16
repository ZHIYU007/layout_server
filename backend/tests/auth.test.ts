import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { hashPassword } from '../src/core/password.js';
import { requirePerm } from '../src/core/rbac.js';
import { roles, userRoles, users } from '../src/db/schema/index.js';

const ADMIN_PASSWORD = 'Test@123456';
const SALES_PASSWORD = 'Sales@123456';
const HEADERS = { 'x-requested-with': 'test' };

let app: FastifyInstance;

function cookieOf(response: { headers: Record<string, unknown> }): string {
  const setCookie = response.headers['set-cookie'];
  return String(setCookie).split(';')[0] ?? '';
}

function login(username: string, password: string) {
  return app.inject({
    method: 'POST',
    url: '/api/auth/login',
    headers: HEADERS,
    payload: { username, password },
  });
}

beforeAll(async () => {
  app = await buildApp({
    dbPath: ':memory:',
    jwtSecret: 'test-secret',
    adminPassword: ADMIN_PASSWORD,
    logger: false,
  });

  // 仅测试用的受保护路由，用来验证权限守卫
  app.get(
    '/api/_test/admin-only',
    { preHandler: [app.authenticate, requirePerm('system:users')] },
    async () => ({ ok: true }),
  );
  app.get(
    '/api/_test/order-view',
    { preHandler: [app.authenticate, requirePerm('order:view')] },
    async () => ({ ok: true }),
  );

  const passwordHash = await hashPassword(SALES_PASSWORD);
  const salesRole = app.db.select().from(roles).where(eq(roles.code, 'sales')).get();
  if (!salesRole) throw new Error('种子数据缺少 sales 角色');
  const sales = app.db
    .insert(users)
    .values({ username: 'sales01', passwordHash, realName: '王销售' })
    .returning({ id: users.id })
    .get();
  app.db.insert(userRoles).values({ userId: sales.id, roleId: salesRole.id }).run();
});

afterAll(async () => {
  await app.close();
});

describe('后端骨架', () => {
  it('健康检查', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('ok');
  });

  it('写操作缺少 X-Requested-With 被拦截', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'admin', password: ADMIN_PASSWORD },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('CSRF_GUARD');
  });

  it('管理员登录成功，Cookie 为 HttpOnly', async () => {
    const res = await login('admin', ADMIN_PASSWORD);
    expect(res.statusCode).toBe(200);
    expect(res.json().user.username).toBe('admin');
    expect(res.json().user.mustChangePassword).toBe(true);

    const setCookie = String(res.headers['set-cookie']);
    expect(setCookie).toContain('oms_token=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');

    const me = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: cookieOf(res) },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().user.roles).toContain('admin');
    expect(me.json().user.permissions).toContain('order:create');
  });

  it('未登录访问受保护接口返回 401', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/auth/me' });
    expect(res.statusCode).toBe(401);
  });

  it('密码错误返回 401', async () => {
    const res = await login('admin', 'wrong-password');
    expect(res.statusCode).toBe(401);
  });

  it('未改初始密码前不能访问其他接口', async () => {
    const res = await login('admin', ADMIN_PASSWORD);
    const blocked = await app.inject({
      method: 'GET',
      url: '/api/_test/order-view',
      headers: { cookie: cookieOf(res) },
    });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json().error.code).toBe('MUST_CHANGE_PASSWORD');
  });

  it('销售没有的权限返回 403，有的权限放行', async () => {
    const res = await login('sales01', SALES_PASSWORD);
    expect(res.statusCode).toBe(200);

    const denied = await app.inject({
      method: 'GET',
      url: '/api/_test/admin-only',
      headers: { cookie: cookieOf(res) },
    });
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error.code).toBe('FORBIDDEN');

    const allowed = await app.inject({
      method: 'GET',
      url: '/api/_test/order-view',
      headers: { cookie: cookieOf(res) },
    });
    expect(allowed.statusCode).toBe(200);
  });

  it('改密后旧密码失效，新密码可登录', async () => {
    const res = await login('admin', ADMIN_PASSWORD);
    const changed = await app.inject({
      method: 'PUT',
      url: '/api/auth/password',
      headers: { ...HEADERS, cookie: cookieOf(res) },
      payload: { oldPassword: ADMIN_PASSWORD, newPassword: 'NewPass@2026' },
    });
    expect(changed.statusCode).toBe(200);

    expect((await login('admin', ADMIN_PASSWORD)).statusCode).toBe(401);

    const relogin = await login('admin', 'NewPass@2026');
    expect(relogin.statusCode).toBe(200);
    expect(relogin.json().user.mustChangePassword).toBe(false);

    const allowed = await app.inject({
      method: 'GET',
      url: '/api/_test/admin-only',
      headers: { cookie: cookieOf(relogin) },
    });
    expect(allowed.statusCode).toBe(200);
  });
});
