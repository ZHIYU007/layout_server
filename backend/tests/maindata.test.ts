import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, createTestApp, createUser, loginAs, type TestUser } from './helpers.js';

const ADMIN_PASSWORD = 'Test@123456';

let app: FastifyInstance;
let admin: TestUser;
let sales1: TestUser;
let sales2: TestUser;
let sales3: TestUser;

let cleanup: () => Promise<void>;

beforeAll(async () => {
  ({ app, cleanup } = await createTestApp({ adminPassword: ADMIN_PASSWORD }));
  // 种子管理员处于"首次登录必须改密"状态，这里另建一个已可用的管理员
  admin = await createUser(app, 'admin01', ['admin'], ADMIN_PASSWORD);
  sales1 = await createUser(app, 'sales01', ['sales']);
  sales2 = await createUser(app, 'sales02', ['sales']);
  sales3 = await createUser(app, 'sales03', ['sales']);
});

afterAll(async () => {
  await cleanup();
});

describe('用户与角色', () => {
  it('管理员新建用户，初始密码登录后必须改密', async () => {
    const cookie = await loginAs(app, admin);
    const res = await api(app, 'POST', '/api/users', cookie, {
      username: 'reviewer01',
      realName: '李工',
      password: 'Review@123',
      roles: ['reviewer'],
    });
    expect(res.statusCode).toBe(201);

    const reviewer = { id: res.json().id, username: 'reviewer01', password: 'Review@123' };
    const reviewerCookie = await loginAs(app, reviewer);
    const me = await api(app, 'GET', '/api/auth/me', reviewerCookie);
    expect(me.json().user.roles).toEqual(['reviewer']);
    expect(me.json().user.mustChangePassword).toBe(true);
  });

  it('用户名重复返回 409', async () => {
    const cookie = await loginAs(app, admin);
    const res = await api(app, 'POST', '/api/users', cookie, {
      username: 'sales01',
      realName: '重复',
      password: 'Pass@123456',
      roles: ['sales'],
    });
    expect(res.statusCode).toBe(409);
  });

  it('销售不能访问用户管理', async () => {
    const cookie = await loginAs(app, sales1);
    expect((await api(app, 'GET', '/api/users', cookie)).statusCode).toBe(403);
  });

  it('角色列表包含 4 个角色，没有设计公司相关权限', async () => {
    const cookie = await loginAs(app, sales1);
    const res = await api(app, 'GET', '/api/roles', cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json().items.map((r: { code: string }) => r.code)).toEqual([
      'admin',
      'sales',
      'reviewer',
      'designer',
    ]);
    const codes = res.json().permissions.map((p: { code: string }) => p.code);
    expect(codes.length).toBeGreaterThan(30);
    expect(codes.some((code: string) => code.startsWith('vendor:'))).toBe(false);

    const byCode = new Map<string, string[]>(
      res.json().items.map((r: { code: string; permissions: string[] }) => [r.code, r.permissions]),
    );
    expect(byCode.get('sales')).toContain('order:create');
    expect(byCode.get('sales')).not.toContain('system:users');
    // 审核人看不到客户
    expect(byCode.get('reviewer')).not.toContain('customer:view');
    expect(byCode.get('reviewer')).toContain('stage:review');
    expect(byCode.get('designer')).toHaveLength(7);
    expect(byCode.get('designer')).toEqual(
      expect.arrayContaining([
        'order:view',
        'stage:start',
        'stage:submit',
        'finding:resolve',
        'file:upload',
        'file:download',
        'file:delete',
      ]),
    );
  });

  it('设计师可以填写自己的设计公司，其他角色不能', async () => {
    const designer = await createUser(app, 'designer01', ['designer']);
    const cookie = await loginAs(app, designer);
    const res = await api(app, 'PUT', '/api/auth/profile', cookie, {
      designerCompany: '某某设计工作室',
    });
    expect(res.statusCode).toBe(200);

    const me = await api(app, 'GET', '/api/auth/me', cookie);
    expect(me.json().user.designerCompany).toBe('某某设计工作室');

    const salesCookie = await loginAs(app, sales1);
    const denied = await api(app, 'PUT', '/api/auth/profile', salesCookie, {
      designerCompany: 'x',
    });
    expect(denied.statusCode).toBe(403);
  });

  it('不能停用自己，停用后该账号无法登录', async () => {
    const cookie = await loginAs(app, admin);
    const self = await api(app, 'PUT', `/api/users/${admin.id}`, cookie, { status: 'disabled' });
    expect(self.statusCode).toBe(400);

    const target = await api(app, 'PUT', `/api/users/${sales2.id}`, cookie, { status: 'disabled' });
    expect(target.statusCode).toBe(200);

    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'x-requested-with': 'test' },
      payload: { username: sales2.username, password: sales2.password },
    });
    expect(login.statusCode).toBe(403);
  });
});

describe('客户', () => {
  it('销售新建客户自动归到自己名下，编号从 C-0001 开始', async () => {
    const cookie = await loginAs(app, sales1);
    const res = await api(app, 'POST', '/api/customers', cookie, {
      name: '某某科技',
      shortName: '某某',
      level: 'A',
      salesOwnerId: sales2.id, // 销售指定别人无效
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().customer.code).toBe('C-0001');
    expect(res.json().customer.salesOwnerId).toBe(sales1.id);
  });

  it('管理员可以把客户建给指定销售', async () => {
    const cookie = await loginAs(app, admin);
    const res = await api(app, 'POST', '/api/customers', cookie, {
      name: '某某电子',
      salesOwnerId: sales3.id,
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().customer.code).toBe('C-0002');
    expect(res.json().customer.salesOwnerId).toBe(sales3.id);
  });

  it('不能把客户建给已停用的销售', async () => {
    const cookie = await loginAs(app, admin);
    const res = await api(app, 'POST', '/api/customers', cookie, {
      name: '某某贸易',
      salesOwnerId: sales2.id,
    });
    expect(res.statusCode).toBe(400);
  });

  it('销售只看得到自己的客户，访问别人的返回 403', async () => {
    const cookie = await loginAs(app, sales1);
    const list = await api(app, 'GET', '/api/customers', cookie);
    expect(list.json().total).toBe(1);
    expect(list.json().items[0].name).toBe('某某科技');

    const other = await api(app, 'GET', '/api/customers/2', cookie);
    expect(other.statusCode).toBe(403);
  });

  it('管理员看得到全部客户', async () => {
    const cookie = await loginAs(app, admin);
    const list = await api(app, 'GET', '/api/customers', cookie);
    expect(list.json().total).toBe(2);
  });

  it('销售可以编辑自己的客户，但不能转给他人', async () => {
    const cookie = await loginAs(app, sales1);
    const ok = await api(app, 'PUT', '/api/customers/1', cookie, { industry: '工业控制' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().customer.industry).toBe('工业控制');

    const transfer = await api(app, 'PUT', '/api/customers/1', cookie, { salesOwnerId: sales2.id });
    expect(transfer.statusCode).toBe(403);
  });

  it('主要联系人唯一：新增主联系人会取消原来的', async () => {
    const cookie = await loginAs(app, sales1);
    const first = await api(app, 'POST', '/api/customers/1/contacts', cookie, {
      name: '张工',
      phone: '13800000001',
      isPrimary: true,
    });
    expect(first.statusCode).toBe(201);

    const second = await api(app, 'POST', '/api/customers/1/contacts', cookie, {
      name: '陈工',
      isPrimary: true,
    });
    expect(second.statusCode).toBe(201);

    const detail = await api(app, 'GET', '/api/customers/1', cookie);
    const primaries = detail.json().contacts.filter((c: { isPrimary: boolean }) => c.isPrimary);
    expect(primaries).toHaveLength(1);
    expect(primaries[0].name).toBe('陈工');
  });

  it('跟进记录可以新增和分页查询', async () => {
    const cookie = await loginAs(app, sales1);
    const created = await api(app, 'POST', '/api/customers/1/followups', cookie, {
      content: '电话沟通了交期，客户希望月底前交付',
    });
    expect(created.statusCode).toBe(201);

    const list = await api(app, 'GET', '/api/customers/1/followups?page=1&pageSize=10', cookie);
    expect(list.json().total).toBe(1);
    expect(list.json().items[0].authorName).toBe('sales01');
  });

  it('没有订单的客户可以删除', async () => {
    const cookie = await loginAs(app, admin);
    const res = await api(app, 'DELETE', '/api/customers/2', cookie);
    expect(res.statusCode).toBe(200);
    expect((await api(app, 'GET', '/api/customers/2', cookie)).statusCode).toBe(404);
  });
});
