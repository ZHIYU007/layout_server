import { and, eq } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Db } from '../db/index.js';
import { permissions, rolePermissions, roles, userRoles, users } from '../db/schema/index.js';
import { AppError, forbidden, unauthorized } from './errors.js';

export interface AuthUser {
  id: number;
  username: string;
  realName: string;
  roles: string[];
  permissions: string[];
  mustChangePassword: boolean;
  /** 设计师自己填写的设计公司 */
  designerCompany: string | null;
}

declare module 'fastify' {
  interface FastifyInstance {
    db: Db;
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
  interface FastifyRequest {
    /** 登录用户。request.user 已被 JWT 插件占用（存放令牌载荷），所以单独用一个字段 */
    authUser: AuthUser | null;
  }
}

/** 首次登录强制改密期间，只有这几个接口可用 */
const ALLOWED_WHEN_PASSWORD_CHANGE_REQUIRED = new Set([
  '/api/auth/me',
  '/api/auth/password',
  '/api/auth/profile',
  '/api/auth/logout',
]);

export function makeAuthenticate(db: Db) {
  return async function authenticate(
    request: FastifyRequest,
    _reply: FastifyReply,
  ): Promise<void> {
    let payload: { sub?: number };
    try {
      payload = await request.jwtVerify<{ sub?: number }>();
    } catch {
      throw unauthorized();
    }
    if (typeof payload.sub !== 'number') throw unauthorized();

    const user = db
      .select()
      .from(users)
      .where(and(eq(users.id, payload.sub), eq(users.isDeleted, false)))
      .get();
    if (!user) throw unauthorized();
    if (user.status !== 'active') throw forbidden('账号已停用');

    const roleRows = db
      .select({ code: roles.code })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.id))
      .where(eq(userRoles.userId, user.id))
      .all();
    const permissionRows = db
      .selectDistinct({ code: permissions.code })
      .from(rolePermissions)
      .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
      .innerJoin(roles, eq(rolePermissions.roleId, roles.id))
      .innerJoin(userRoles, eq(roles.id, userRoles.roleId))
      .where(eq(userRoles.userId, user.id))
      .all();

    request.authUser = {
      id: user.id,
      username: user.username,
      realName: user.realName,
      roles: roleRows.map((row) => row.code),
      permissions: permissionRows.map((row) => row.code),
      mustChangePassword: user.mustChangePassword,
      designerCompany: user.designerCompany,
    };

    const path = request.url.split('?')[0] ?? '';
    if (user.mustChangePassword && !ALLOWED_WHEN_PASSWORD_CHANGE_REQUIRED.has(path)) {
      throw new AppError(403, 'MUST_CHANGE_PASSWORD', '请先修改初始密码');
    }
  };
}

export function currentUser(request: FastifyRequest): AuthUser {
  if (!request.authUser) throw unauthorized();
  return request.authUser;
}
