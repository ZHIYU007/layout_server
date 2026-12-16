import type { HTTPMethods } from 'fastify';
import type { FastifyInstance } from 'fastify';
import { hashPassword } from '../src/core/password.js';
import { roles, userRoles, users } from '../src/db/schema/index.js';

export const HEADERS = { 'x-requested-with': 'test' };

export interface TestUser {
  id: number;
  username: string;
  password: string;
}

export async function createUser(
  app: FastifyInstance,
  username: string,
  roleCodes: string[],
  password = 'Pass@123456',
): Promise<TestUser> {
  const passwordHash = await hashPassword(password);
  const roleRows = app.db
    .select()
    .from(roles)
    .all()
    .filter((role) => roleCodes.includes(role.code));
  const user = app.db
    .insert(users)
    .values({ username, passwordHash, realName: username })
    .returning({ id: users.id })
    .get();
  app.db
    .insert(userRoles)
    .values(roleRows.map((role) => ({ userId: user.id, roleId: role.id })))
    .run();
  return { id: user.id, username, password };
}

/** 登录并返回 Cookie 请求头 */
export async function loginAs(app: FastifyInstance, user: TestUser): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    headers: HEADERS,
    payload: { username: user.username, password: user.password },
  });
  if (res.statusCode !== 200) throw new Error(`登录失败：${res.statusCode} ${res.body}`);
  return String(res.headers['set-cookie']).split(';')[0] ?? '';
}

export function api(
  app: FastifyInstance,
  method: HTTPMethods,
  url: string,
  cookie: string,
  payload?: unknown,
) {
  return app.inject({
    method,
    url,
    headers: { ...HEADERS, cookie },
    payload: payload as Record<string, unknown> | undefined,
  });
}
