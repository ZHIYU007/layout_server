import { and, asc, eq, inArray, like, or, type SQL } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { currentUser } from '../../core/auth.js';
import { writeAudit } from '../../core/audit.js';
import { badRequest, conflict, notFound } from '../../core/errors.js';
import { hashPassword } from '../../core/password.js';
import { requirePerm } from '../../core/rbac.js';
import {
  permissions,
  rolePermissions,
  roles,
  userRoles,
  users,
} from '../../db/schema/index.js';

const idParamSchema = z.object({ id: z.coerce.number().int().positive() });

const createUserSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3)
    .max(50)
    .regex(/^[a-zA-Z0-9_.-]+$/, '用户名只能包含字母、数字、下划线、点和连字符'),
  realName: z.string().trim().min(1).max(50),
  password: z.string().min(8).max(200),
  phone: z.string().trim().max(20).nullish(),
  email: z.string().trim().max(100).nullish(),
  roles: z.array(z.string()).min(1),
});

const updateUserSchema = z.object({
  realName: z.string().trim().min(1).max(50).optional(),
  phone: z.string().trim().max(20).nullish(),
  email: z.string().trim().max(100).nullish(),
  status: z.enum(['active', 'disabled']).optional(),
  password: z.string().min(8).max(200).optional(),
  designerCompany: z.string().trim().max(200).nullish(),
});

const userListSchema = z.object({
  keyword: z.string().trim().optional(),
  status: z.enum(['active', 'disabled']).optional(),
});

const rolesBodySchema = z.object({ roles: z.array(z.string()).min(1) });
const permissionsBodySchema = z.object({ permissions: z.array(z.string()) });

function meta(request: FastifyRequest) {
  return { ip: request.ip, userAgent: request.headers['user-agent'] ?? null };
}

function roleRowsByCodes(db: FastifyInstance['db'], codes: string[]) {
  const unique = [...new Set(codes)];
  const rows = db.select().from(roles).where(inArray(roles.code, unique)).all();
  if (rows.length !== unique.length) throw badRequest('包含不存在的角色');
  return rows;
}

export async function iamRoutes(app: FastifyInstance): Promise<void> {
  // ---- 角色与权限 ----

  app.get('/roles', { preHandler: [app.authenticate] }, async () => {
    const roleRows = app.db.select().from(roles).orderBy(asc(roles.id)).all();
    const links = app.db
      .select({ roleId: rolePermissions.roleId, code: permissions.code })
      .from(rolePermissions)
      .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
      .all();
    const allPermissions = app.db.select().from(permissions).orderBy(asc(permissions.id)).all();

    return {
      items: roleRows.map((role) => ({
        ...role,
        permissions: links.filter((link) => link.roleId === role.id).map((link) => link.code),
      })),
      permissions: allPermissions,
    };
  });

  app.put(
    '/roles/:id/permissions',
    { preHandler: [app.authenticate, requirePerm('system:roles')] },
    async (request) => {
      const { id } = idParamSchema.parse(request.params);
      const { permissions: codes } = permissionsBodySchema.parse(request.body);
      const actor = currentUser(request);

      const role = app.db.select().from(roles).where(eq(roles.id, id)).get();
      if (!role) throw notFound('角色不存在');

      const uniqueCodes = [...new Set(codes)];
      const permissionRows = uniqueCodes.length
        ? app.db.select().from(permissions).where(inArray(permissions.code, uniqueCodes)).all()
        : [];
      if (permissionRows.length !== uniqueCodes.length) throw badRequest('包含不存在的权限点');

      app.db.transaction((tx) => {
        tx.delete(rolePermissions).where(eq(rolePermissions.roleId, id)).run();
        if (permissionRows.length > 0) {
          tx.insert(rolePermissions)
            .values(permissionRows.map((p) => ({ roleId: id, permissionId: p.id })))
            .run();
        }
        writeAudit(tx, {
          actorId: actor.id,
          actorName: actor.realName,
          action: 'role.permissions.update',
          entityType: 'role',
          entityId: id,
          after: { permissions: uniqueCodes },
          ...meta(request),
        });
      });
      return { ok: true };
    },
  );

  // ---- 用户 ----

  app.get(
    '/users',
    { preHandler: [app.authenticate, requirePerm('system:users')] },
    async (request) => {
      const { keyword, status } = userListSchema.parse(request.query);
      const conditions: (SQL | undefined)[] = [eq(users.isDeleted, false)];
      if (status) conditions.push(eq(users.status, status));
      if (keyword) {
        conditions.push(
          or(like(users.username, `%${keyword}%`), like(users.realName, `%${keyword}%`)),
        );
      }

      const rows = app.db
        .select({
          id: users.id,
          username: users.username,
          realName: users.realName,
          phone: users.phone,
          email: users.email,
          status: users.status,
          lastLoginAt: users.lastLoginAt,
          designerCompany: users.designerCompany,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(and(...conditions))
        .orderBy(asc(users.id))
        .all();

      const links = app.db
        .select({ userId: userRoles.userId, code: roles.code })
        .from(userRoles)
        .innerJoin(roles, eq(userRoles.roleId, roles.id))
        .all();

      return {
        items: rows.map((user) => ({
          ...user,
          roles: links.filter((link) => link.userId === user.id).map((link) => link.code),
        })),
      };
    },
  );

  app.post(
    '/users',
    { preHandler: [app.authenticate, requirePerm('system:users')] },
    async (request, reply) => {
      const body = createUserSchema.parse(request.body);
      const actor = currentUser(request);

      if (app.db.select().from(users).where(eq(users.username, body.username)).get()) {
        throw conflict('用户名已存在');
      }
      const roleRows = roleRowsByCodes(app.db, body.roles);
      const passwordHash = await hashPassword(body.password);

      const created = app.db.transaction((tx) => {
        const inserted = tx
          .insert(users)
          .values({
            username: body.username,
            passwordHash,
            realName: body.realName,
            phone: body.phone ?? null,
            email: body.email ?? null,
            mustChangePassword: true,
          })
          .returning({ id: users.id })
          .get();
        tx.insert(userRoles)
          .values(roleRows.map((role) => ({ userId: inserted.id, roleId: role.id })))
          .run();
        writeAudit(tx, {
          actorId: actor.id,
          actorName: actor.realName,
          action: 'user.create',
          entityType: 'user',
          entityId: inserted.id,
          after: { username: body.username, realName: body.realName, roles: body.roles },
          ...meta(request),
        });
        return inserted;
      });

      reply.status(201);
      return { id: created.id };
    },
  );

  app.put(
    '/users/:id',
    { preHandler: [app.authenticate, requirePerm('system:users')] },
    async (request) => {
      const { id } = idParamSchema.parse(request.params);
      const body = updateUserSchema.parse(request.body);
      const actor = currentUser(request);

      const target = app.db
        .select()
        .from(users)
        .where(and(eq(users.id, id), eq(users.isDeleted, false)))
        .get();
      if (!target) throw notFound('用户不存在');
      if (id === actor.id && body.status === 'disabled') {
        throw badRequest('不能停用自己的账号');
      }

      const patch: Partial<typeof users.$inferInsert> = {};
      if (body.realName !== undefined) patch.realName = body.realName;
      if (body.phone !== undefined) patch.phone = body.phone ?? null;
      if (body.email !== undefined) patch.email = body.email ?? null;
      if (body.status !== undefined) patch.status = body.status;
    if (body.designerCompany !== undefined) patch.designerCompany = body.designerCompany ?? null;
      if (body.password !== undefined) {
        patch.passwordHash = await hashPassword(body.password);
        patch.mustChangePassword = true;
      }
      if (Object.keys(patch).length === 0) return { ok: true };

      app.db.transaction((tx) => {
        tx.update(users).set(patch).where(eq(users.id, id)).run();
        // 审计不记录密码
        const { passwordHash: _ignored, ...safePatch } = patch;
        writeAudit(tx, {
          actorId: actor.id,
          actorName: actor.realName,
          action: 'user.update',
          entityType: 'user',
          entityId: id,
          before: {
            realName: target.realName,
            phone: target.phone,
            email: target.email,
            status: target.status,
          },
          after: { ...safePatch, passwordReset: body.password !== undefined },
          ...meta(request),
        });
      });
      return { ok: true };
    },
  );

  app.put(
    '/users/:id/roles',
    { preHandler: [app.authenticate, requirePerm('system:users')] },
    async (request) => {
      const { id } = idParamSchema.parse(request.params);
      const { roles: codes } = rolesBodySchema.parse(request.body);
      const actor = currentUser(request);

      const target = app.db
        .select()
        .from(users)
        .where(and(eq(users.id, id), eq(users.isDeleted, false)))
        .get();
      if (!target) throw notFound('用户不存在');
      if (id === actor.id) throw badRequest('不能修改自己的角色');

      const roleRows = roleRowsByCodes(app.db, codes);
      const uniqueCodes = roleRows.map((role) => role.code);

      app.db.transaction((tx) => {
        tx.delete(userRoles).where(eq(userRoles.userId, id)).run();
        tx.insert(userRoles)
          .values(roleRows.map((role) => ({ userId: id, roleId: role.id })))
          .run();
        writeAudit(tx, {
          actorId: actor.id,
          actorName: actor.realName,
          action: 'user.roles.update',
          entityType: 'user',
          entityId: id,
          after: { roles: uniqueCodes },
          ...meta(request),
        });
      });
      return { ok: true };
    },
  );
}
