import { eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { config } from '../../config.js';
import { currentUser } from '../../core/auth.js';
import { writeAudit } from '../../core/audit.js';
import { AppError, badRequest, forbidden, unauthorized } from '../../core/errors.js';
import { users } from '../../db/schema/index.js';
import { changePassword, login, recordLogin } from './service.js';

const COOKIE_NAME = 'oms_token';
const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60 * 1000;

interface LoginAttempt {
  failures: number;
  lockedUntil: number;
}

/** 登录失败计数，进程内保存，重启后清零 */
const attempts = new Map<string, LoginAttempt>();

const loginSchema = z.object({
  username: z.string().trim().min(1).max(50),
  password: z.string().min(1).max(200),
});

const passwordSchema = z.object({
  oldPassword: z.string().min(1).max(200),
  newPassword: z.string().min(8).max(200),
});

const profileSchema = z.object({
  designerCompany: z.string().trim().max(200).nullish(),
});

function requestMeta(request: FastifyRequest) {
  return { ip: request.ip, userAgent: request.headers['user-agent'] ?? null };
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post('/login', async (request, reply) => {
    const { username, password } = loginSchema.parse(request.body);
    const key = username.toLowerCase();
    const now = Date.now();

    let attempt = attempts.get(key);
    if (attempt && attempt.lockedUntil > 0 && attempt.lockedUntil <= now) {
      attempt = undefined; // 锁定时间已过，重新计数
    }
    if (attempt && attempt.lockedUntil > now) {
      throw new AppError(429, 'TOO_MANY_ATTEMPTS', '登录失败次数过多，请 15 分钟后再试');
    }

    const user = await login(app.db, username, password);
    if (!user) {
      const failures = (attempt?.failures ?? 0) + 1;
      attempts.set(key, {
        failures,
        lockedUntil: failures >= MAX_FAILURES ? now + LOCK_MS : 0,
      });
      writeAudit(app.db, {
        actorName: username,
        action: 'auth.login.failed',
        entityType: 'user',
        ...requestMeta(request),
      });
      throw unauthorized('用户名或密码错误');
    }
    if (user.status !== 'active') throw forbidden('账号已停用');

    attempts.delete(key);
    recordLogin(app.db, user.id);

    const token = app.jwt.sign({ sub: user.id }, { expiresIn: `${config.sessionHours}h` });
    reply.setCookie(COOKIE_NAME, token, {
      path: '/',
      httpOnly: true,
      sameSite: 'strict',
      secure: config.cookieSecure,
      maxAge: config.sessionHours * 60 * 60,
    });
    writeAudit(app.db, {
      actorId: user.id,
      actorName: user.realName,
      action: 'auth.login.success',
      entityType: 'user',
      entityId: user.id,
      ...requestMeta(request),
    });

    return {
      user: {
        id: user.id,
        username: user.username,
        realName: user.realName,
        mustChangePassword: user.mustChangePassword,
      },
    };
  });

  app.post('/logout', async (_request, reply) => {
    reply.clearCookie(COOKIE_NAME, { path: '/' });
    return { ok: true };
  });

  app.get('/me', { preHandler: [app.authenticate] }, async (request) => ({
    user: currentUser(request),
  }));

  app.put('/password', { preHandler: [app.authenticate] }, async (request) => {
    const { oldPassword, newPassword } = passwordSchema.parse(request.body);
    const user = currentUser(request);

    const changed = await changePassword(app.db, user.id, oldPassword, newPassword);
    if (!changed) throw badRequest('原密码不正确');

    writeAudit(app.db, {
      actorId: user.id,
      actorName: user.realName,
      action: 'auth.password.changed',
      entityType: 'user',
      entityId: user.id,
      ...requestMeta(request),
    });
    return { ok: true };
  });

  /** 设计师填写自己的设计公司。只是个展示字段，不参与权限 */
  app.put('/profile', { preHandler: [app.authenticate] }, async (request) => {
    const { designerCompany } = profileSchema.parse(request.body);
    const user = currentUser(request);
    if (!user.roles.includes('designer')) throw forbidden('只有设计师可以填写设计公司');

    const value = designerCompany || null;
    app.db.update(users).set({ designerCompany: value }).where(eq(users.id, user.id)).run();
    writeAudit(app.db, {
      actorId: user.id,
      actorName: user.realName,
      action: 'auth.profile.update',
      entityType: 'user',
      entityId: user.id,
      after: { designerCompany: value },
      ...requestMeta(request),
    });
    return { ok: true };
  });
}
