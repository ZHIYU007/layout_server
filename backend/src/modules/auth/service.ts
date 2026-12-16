import { eq } from 'drizzle-orm';
import { hashPassword, verifyPassword } from '../../core/password.js';
import type { Db } from '../../db/index.js';
import { users } from '../../db/schema/index.js';

export interface LoginUser {
  id: number;
  username: string;
  realName: string;
  status: 'active' | 'disabled';
  mustChangePassword: boolean;
}

/** 用户名不存在或密码错误都返回 null，不区分 */
export async function login(db: Db, username: string, password: string): Promise<LoginUser | null> {
  const user = db.select().from(users).where(eq(users.username, username)).get();
  if (!user || user.isDeleted) return null;
  if (!(await verifyPassword(password, user.passwordHash))) return null;
  return {
    id: user.id,
    username: user.username,
    realName: user.realName,
    status: user.status,
    mustChangePassword: user.mustChangePassword,
  };
}

export function recordLogin(db: Db, userId: number): void {
  db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, userId)).run();
}

/** 原密码不正确时返回 false */
export async function changePassword(
  db: Db,
  userId: number,
  oldPassword: string,
  newPassword: string,
): Promise<boolean> {
  const user = db.select().from(users).where(eq(users.id, userId)).get();
  if (!user) return false;
  if (!(await verifyPassword(oldPassword, user.passwordHash))) return false;

  const passwordHash = await hashPassword(newPassword);
  db.update(users)
    .set({ passwordHash, mustChangePassword: false })
    .where(eq(users.id, userId))
    .run();
  return true;
}
