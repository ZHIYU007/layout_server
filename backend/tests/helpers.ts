import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { HTTPMethods } from 'fastify';
import type { FastifyInstance } from 'fastify';
import { buildApp, type BuildAppOptions } from '../src/app.js';
import { hashPassword } from '../src/core/password.js';
import { roles, userRoles, users } from '../src/db/schema/index.js';

export const HEADERS = { 'x-requested-with': 'test' };

/** 测试用应用：内存数据库 + 临时文件目录，结束后一并清理 */
export async function createTestApp(options: BuildAppOptions = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'oms-test-'));
  const app = await buildApp({
    dbPath: ':memory:',
    filesDir: path.join(dir, 'files'),
    jwtSecret: 'test-secret',
    logger: false,
    ...options,
  });
  return {
    app,
    cleanup: async () => {
      await app.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

export interface UploadFilePart {
  name: string;
  content: Buffer | string;
  type?: string;
}

function multipartBody(fields: Record<string, string>, files: UploadFilePart[]) {
  const boundary = '----omsTestBoundary';
  const chunks: Buffer[] = [];
  for (const [key, value] of Object.entries(fields)) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`,
        'utf8',
      ),
    );
  }
  for (const file of files) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${file.name}"\r\nContent-Type: ${file.type ?? 'application/octet-stream'}\r\n\r\n`,
        'utf8',
      ),
      typeof file.content === 'string' ? Buffer.from(file.content, 'utf8') : file.content,
      Buffer.from('\r\n'),
    );
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    payload: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

/** 模拟浏览器上传文件 */
export function upload(
  app: FastifyInstance,
  url: string,
  cookie: string,
  fields: Record<string, string>,
  files: UploadFilePart[],
) {
  const { payload, contentType } = multipartBody(fields, files);
  return app.inject({
    method: 'POST',
    url,
    headers: { ...HEADERS, cookie, 'content-type': contentType },
    payload,
  });
}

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
