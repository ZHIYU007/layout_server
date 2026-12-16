import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { api, createUser, loginAs, type TestUser } from './helpers.js';

const ADMIN_PASSWORD = 'Test@123456';

let app: FastifyInstance;
let admin: TestUser;
let sales1: TestUser;
let sales2: TestUser;
let pm: TestUser;
let reviewer: TestUser;
let vendorId: number;
let orderId: number;

beforeAll(async () => {
  app = await buildApp({
    dbPath: ':memory:',
    jwtSecret: 'test-secret',
    adminPassword: ADMIN_PASSWORD,
    logger: false,
  });
  // 种子管理员处于"首次登录必须改密"状态，这里另建一个已可用的管理员
  admin = await createUser(app, 'admin01', ['admin'], ADMIN_PASSWORD);
  sales1 = await createUser(app, 'sales01', ['sales']);
  sales2 = await createUser(app, 'sales02', ['sales']);
  pm = await createUser(app, 'pm01', ['pm']);
  reviewer = await createUser(app, 'reviewer01', ['reviewer']);

  const adminCookie = await loginAs(app, admin);
  const customerA = await api(app, 'POST', '/api/customers', adminCookie, {
    name: '客户A',
    salesOwnerId: sales1.id,
  });
  await api(app, 'POST', '/api/customers', adminCookie, {
    name: '客户B',
    salesOwnerId: sales2.id,
  });
  const vendor = await api(app, 'POST', '/api/vendors', adminCookie, { name: '某某设计' });
  vendorId = vendor.json().vendor.id;
  expect(customerA.json().customer.id).toBe(1);
});

afterAll(async () => {
  await app.close();
});

describe('订单', () => {
  it('销售为自家客户新建订单，自动生成 5 个环节', async () => {
    const cookie = await loginAs(app, sales1);
    const res = await api(app, 'POST', '/api/orders', cookie, {
      customerId: 1,
      projectName: '电机驱动',
      boardName: '电机驱动板',
      layerCount: 4,
      orderAmountCents: 1250000,
      promisedDate: '2099-12-31',
    });
    expect(res.statusCode).toBe(201);
    orderId = res.json().order.id;

    expect(res.json().order.orderNo).toMatch(/^SO-\d{8}-001$/);
    expect(res.json().order.status).toBe('draft');
    expect(res.json().order.salesOwnerId).toBe(sales1.id);
    expect(res.json().warning).toBe('ok');

    const stages = res.json().stages;
    expect(stages.map((s: { seq: number }) => s.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(stages.map((s: { customerConfirmMode: string }) => s.customerConfirmMode)).toEqual([
      'required',
      'on_issue',
      'required',
      'optional',
      'required',
    ]);
    expect(stages.every((s: { status: string }) => s.status === 'not_started')).toBe(true);
  });

  it('销售不能为别人的客户建订单，审核人不能建订单', async () => {
    const salesCookie = await loginAs(app, sales1);
    const wrongCustomer = await api(app, 'POST', '/api/orders', salesCookie, {
      customerId: 2,
      projectName: 'x',
      boardName: 'y',
    });
    expect(wrongCustomer.statusCode).toBe(403);

    const reviewerCookie = await loginAs(app, reviewer);
    const noPerm = await api(app, 'POST', '/api/orders', reviewerCookie, {
      customerId: 1,
      projectName: 'x',
      boardName: 'y',
    });
    expect(noPerm.statusCode).toBe(403);
  });

  it('金额按权限显示：审核人看不到金额和成本', async () => {
    const cookie = await loginAs(app, reviewer);
    const res = await api(app, 'GET', `/api/orders/${orderId}`, cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json().order.orderAmountCents).toBeNull();
    expect(res.json().order.costAmountCents).toBeNull();
  });

  it('提交后进入待派单，重复提交返回 400', async () => {
    const cookie = await loginAs(app, sales1);
    const res = await api(app, 'POST', `/api/orders/${orderId}/submit`, cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json().order.status).toBe('pending_assign');

    const again = await api(app, 'POST', `/api/orders/${orderId}/submit`, cookie);
    expect(again.statusCode).toBe(400);
  });

  it('销售不能派单', async () => {
    const cookie = await loginAs(app, sales1);
    const res = await api(app, 'POST', `/api/orders/${orderId}/assign`, cookie, {
      vendorId,
      pmOwnerId: pm.id,
      reviewerId: reviewer.id,
    });
    expect(res.statusCode).toBe(403);
  });

  it('项目经理派单：自动排计划日期，指定审核人', async () => {
    const cookie = await loginAs(app, pm);
    const res = await api(app, 'POST', `/api/orders/${orderId}/assign`, cookie, {
      vendorId,
      pmOwnerId: pm.id,
      reviewerId: reviewer.id,
      plannedDates: { '5': '2099-12-25' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().order.status).toBe('in_progress');
    expect(res.json().order.currentStageSeq).toBe(1);
    expect(res.json().order.vendorId).toBe(vendorId);
    expect(res.json().warnings).toEqual([]);

    const stages = res.json().stages;
    expect(stages.every((s: { plannedDate: string | null }) => s.plannedDate !== null)).toBe(true);
    expect(stages.every((s: { reviewerId: number | null }) => s.reviewerId === reviewer.id)).toBe(
      true,
    );
    // ①② 可并行，默认各 2 天；③ 在两者之后 7 天
    expect(stages[0].plannedDate).toBe(stages[1].plannedDate);
    expect(stages[4].plannedDate).toBe('2099-12-25');
  });

  it('计划日期晚于承诺交期时给出提醒', async () => {
    const cookie = await loginAs(app, pm);
    const res = await api(app, 'POST', `/api/orders/${orderId}/assign`, cookie, {
      vendorId,
      pmOwnerId: pm.id,
      reviewerId: reviewer.id,
      plannedDates: { '5': '2100-01-10' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().warnings).toHaveLength(1);
    expect(res.json().warnings[0]).toContain('晚于承诺交期');
  });

  it('销售可改基本信息，不能改成本和交期', async () => {
    const cookie = await loginAs(app, sales1);
    const ok = await api(app, 'PUT', `/api/orders/${orderId}`, cookie, {
      remark: '客户要求每周同步进度',
      orderAmountCents: 1300000,
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().order.remark).toBe('客户要求每周同步进度');

    const cost = await api(app, 'PUT', `/api/orders/${orderId}`, cookie, { costAmountCents: 800000 });
    expect(cost.statusCode).toBe(403);

    const date = await api(app, 'PUT', `/api/orders/${orderId}`, cookie, { promisedDate: '2099-11-30' });
    expect(date.statusCode).toBe(403);

    const pmCookie = await loginAs(app, pm);
    const pmEdit = await api(app, 'PUT', `/api/orders/${orderId}`, pmCookie, {
      costAmountCents: 800000,
    });
    expect(pmEdit.statusCode).toBe(200);
    expect(pmEdit.json().order.costAmountCents).toBe(800000);
  });

  it('列表：销售只看自己的订单，可按状态和超期筛选', async () => {
    const salesCookie = await loginAs(app, sales1);
    const own = await api(app, 'GET', '/api/orders', salesCookie);
    expect(own.json().total).toBe(1);
    expect(own.json().items[0].stageName).toBe('原理图定稿确认');

    const otherCookie = await loginAs(app, sales2);
    expect((await api(app, 'GET', '/api/orders', otherCookie)).json().total).toBe(0);

    const pmCookie = await loginAs(app, pm);
    const inProgress = await api(app, 'GET', '/api/orders?status=in_progress', pmCookie);
    expect(inProgress.json().total).toBe(1);
    const overdue = await api(app, 'GET', '/api/orders?overdue=true', pmCookie);
    expect(overdue.json().total).toBe(0);
    const keyword = await api(app, 'GET', '/api/orders?keyword=电机', pmCookie);
    expect(keyword.json().total).toBe(1);
  });

  it('挂起后记住原状态，恢复后回到原状态', async () => {
    const cookie = await loginAs(app, pm);
    const suspended = await api(app, 'POST', `/api/orders/${orderId}/suspend`, cookie, {
      reason: '等待客户补充结构图',
    });
    expect(suspended.statusCode).toBe(200);
    expect(suspended.json().order.status).toBe('suspended');
    expect(suspended.json().order.resumeStatus).toBe('in_progress');

    const resumed = await api(app, 'POST', `/api/orders/${orderId}/resume`, cookie);
    expect(resumed.json().order.status).toBe('in_progress');
    expect(resumed.json().order.resumeStatus).toBeNull();
  });

  it('有未结束订单的客户不能删除', async () => {
    const cookie = await loginAs(app, admin);
    const res = await api(app, 'DELETE', '/api/customers/1', cookie);
    expect(res.statusCode).toBe(409);
  });

  it('已开始订单项目经理不能取消，管理员可以', async () => {
    const pmCookie = await loginAs(app, pm);
    const denied = await api(app, 'POST', `/api/orders/${orderId}/cancel`, pmCookie, {
      reason: '客户取消项目',
    });
    expect(denied.statusCode).toBe(403);

    const adminCookie = await loginAs(app, admin);
    const cancelled = await api(app, 'POST', `/api/orders/${orderId}/cancel`, adminCookie, {
      reason: '客户取消项目',
    });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json().order.status).toBe('cancelled');

    const edit = await api(app, 'PUT', `/api/orders/${orderId}`, pmCookie, { remark: '改不了' });
    expect(edit.statusCode).toBe(400);
  });

  it('时间轴按时间倒序记录全部动作', async () => {
    const cookie = await loginAs(app, admin);
    const res = await api(app, 'GET', `/api/orders/${orderId}/timeline`, cookie);
    const actions = res.json().items.map((item: { action: string }) => item.action);
    // 派单两次：一次自动排期，一次为验证交期提醒而重新派单
    expect(actions).toEqual([
      'cancel',
      'resume',
      'suspend',
      'assign',
      'assign',
      'submit',
      'create',
    ]);
    expect(res.json().items[0].operatorName).toBe('admin01');
  });
});
