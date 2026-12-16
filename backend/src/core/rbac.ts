import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AuthUser } from './auth.js';
import { forbidden, unauthorized } from './errors.js';

export const ADMIN_ROLE = 'admin';

export function hasRole(user: AuthUser, role: string): boolean {
  return user.roles.includes(role);
}

/** 管理员角色拥有全部权限，不依赖权限点表 */
export function hasPermission(user: AuthUser, code: string): boolean {
  return hasRole(user, ADMIN_ROLE) || user.permissions.includes(code);
}

/** 路由守卫：要求具备全部列出的权限点 */
export function requirePerm(...codes: string[]) {
  return async function (request: FastifyRequest, _reply: FastifyReply): Promise<void> {
    if (!request.authUser) throw unauthorized();
    if (!codes.every((code) => hasPermission(request.authUser!, code))) {
      throw forbidden();
    }
  };
}
