import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, createTestApp, createUser, loginAs, type TestUser } from './helpers.js';

const ADMIN_PASSWORD = 'Test@123456';

let app: FastifyInstance;
let admin: TestUser;
let sales1: TestUser;
let sales2: TestUser;
let reviewer: TestUser;
let reviewer2: TestUser;
let designer: TestUser;
let orderId: number;

let cleanup: () => Promise<void>;

beforeAll(async () => {
  ({ app, cleanup } = await createTestApp({ adminPassword: ADMIN_PASSWORD }));
  // 种子管理员处于"首次登录必须改密"状态，这里另建一个已可用的管理员
  admin = await createUser(app, 'admin01', ['admin'], ADMIN_PASSWORD);
  sales1 = await createUser(app, 'sales01', ['sales']);
  sales2 = await createUser(app, 'sales02', ['sales']);
  reviewer = await createUser(app, 'reviewer01', ['reviewer']);
  reviewer2 = await createUser(app, 'reviewer02', ['reviewer']);
  designer = await createUser(app, 'designer01', ['designer']);

  const adminCookie = await loginAs(app, admin);
  const customerA = await api(app, 'POST', '/api/customers', adminCookie, {
    name: '客户A',
    salesOwnerId: sales1.id,
  });
  await api(app, 'POST', '/api/customers', adminCookie, {
    name: '客户B',
    salesOwnerId: sales2.id,
  });
  expect(customerA.json().customer.id).toBe(1);
});

afterAll(async () => {
  await cleanup();
});

describe('订单', () => {
  it('销售为自家客户新建订单，自动生成 4 个环节', async () => {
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
    // 序号从 2 开始：原环节 ① 原理图定稿确认已取消
    expect(stages.map((s: { seq: number }) => s.seq)).toEqual([2, 3, 4, 5]);
    expect(stages.map((s: { customerConfirmMode: string }) => s.customerConfirmMode)).toEqual([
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
      designerId: designer.id,
      pmOwnerId: admin.id,
      reviewerId: reviewer.id,
    });
    expect(res.statusCode).toBe(403);
  });

  it('派单要求对方是设计师，审核人必须是审核工程师或管理员', async () => {
    const cookie = await loginAs(app, admin);
    const notDesigner = await api(app, 'POST', `/api/orders/${orderId}/assign`, cookie, {
      designerId: reviewer.id,
      pmOwnerId: admin.id,
      reviewerId: reviewer.id,
    });
    expect(notDesigner.statusCode).toBe(400);
    expect(notDesigner.json().error.message).toContain('设计师');

    const notReviewer = await api(app, 'POST', `/api/orders/${orderId}/assign`, cookie, {
      designerId: designer.id,
      pmOwnerId: admin.id,
      reviewerId: sales1.id,
    });
    expect(notReviewer.statusCode).toBe(400);
    expect(notReviewer.json().error.message).toContain('审核人');
  });

  it('管理员派单：自动排计划日期，指定设计师和审核人', async () => {
    const cookie = await loginAs(app, admin);
    const res = await api(app, 'POST', `/api/orders/${orderId}/assign`, cookie, {
      designerId: designer.id,
      pmOwnerId: admin.id,
      reviewerId: reviewer.id,
      reviewerIds: { '5': reviewer2.id },
      plannedDates: { '5': '2099-12-25' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().order.status).toBe('in_progress');
    expect(res.json().order.currentStageSeq).toBe(2);
    expect(res.json().order.designerId).toBe(designer.id);
    expect(res.json().designer.realName).toBe('designer01');
    expect(res.json().warnings).toEqual([]);

    const stages = res.json().stages;
    expect(stages.every((s: { plannedDate: string | null }) => s.plannedDate !== null)).toBe(true);
    // 最后一个环节单独指派给另一个审核人，其余用订单的默认审核人
    expect(stages.map((s: { reviewerId: number | null }) => s.reviewerId)).toEqual([
      reviewer.id,
      reviewer.id,
      reviewer.id,
      reviewer2.id,
    ]);
    // 第一个环节默认 2 天，之后每个环节在前一个之后顺延
    expect(stages[0].plannedDate < stages[1].plannedDate).toBe(true);
    expect(stages[3].plannedDate).toBe('2099-12-25');
  });

  it('计划日期晚于承诺交期时给出提醒', async () => {
    const cookie = await loginAs(app, admin);
    const res = await api(app, 'POST', `/api/orders/${orderId}/assign`, cookie, {
      designerId: designer.id,
      pmOwnerId: admin.id,
      reviewerId: reviewer.id,
      reviewerIds: { '5': reviewer2.id },
      plannedDates: { '5': '2100-01-10' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().warnings).toHaveLength(1);
    expect(res.json().warnings[0]).toContain('晚于承诺交期');
  });

  it('审核人只看得到指派给自己的订单，且看不到客户信息和金额', async () => {
    const cookie = await loginAs(app, reviewer);
    const detail = await api(app, 'GET', `/api/orders/${orderId}`, cookie);
    expect(detail.statusCode).toBe(200);
    expect(detail.json().customer).toBeNull();
    expect(detail.json().contact).toBeNull();
    expect(detail.json().order.orderAmountCents).toBeNull();
    expect(detail.json().order.costAmountCents).toBeNull();
    // 上下游都看得到
    expect(detail.json().stages).toHaveLength(4);

    const list = await api(app, 'GET', '/api/orders', cookie);
    expect(list.json().total).toBe(1);
    expect(list.json().items[0].customerName).toBeNull();

    // 只被指派了环节 ⑤ 的审核人也能看到整张订单
    const fifth = await api(app, 'GET', `/api/orders/${orderId}`, await loginAs(app, reviewer2));
    expect(fifth.statusCode).toBe(200);

    // 完全没被指派的审核人看不到订单，也看不到客户
    const outsider = await createUser(app, 'reviewer03', ['reviewer']);
    const outsiderCookie = await loginAs(app, outsider);
    expect((await api(app, 'GET', `/api/orders/${orderId}`, outsiderCookie)).statusCode).toBe(403);
    expect((await api(app, 'GET', '/api/orders', outsiderCookie)).json().total).toBe(0);
    expect((await api(app, 'GET', '/api/customers', outsiderCookie)).statusCode).toBe(403);
  });

  it('设计师只看得到分配给自己的订单，且看不到客户、销售和金额', async () => {
    const cookie = await loginAs(app, designer);
    const detail = await api(app, 'GET', `/api/orders/${orderId}`, cookie);
    expect(detail.statusCode).toBe(200);
    expect(detail.json().customer).toBeNull();
    expect(detail.json().contact).toBeNull();
    expect(detail.json().salesOwner).toBeNull();
    expect(detail.json().order.orderAmountCents).toBeNull();
    expect(detail.json().order.costAmountCents).toBeNull();
    expect(detail.json().designer.id).toBe(designer.id);
    expect(detail.json().stages).toHaveLength(4);

    const list = await api(app, 'GET', '/api/orders', cookie);
    expect(list.json().total).toBe(1);
    expect(list.json().items[0].customerName).toBeNull();
    expect(list.json().items[0].salesOwnerName).toBeNull();

    // 时间轴里只有环节的事件，没有订单级的派单
    const timeline = await api(app, 'GET', `/api/orders/${orderId}/timeline`, cookie);
    expect(timeline.json().items).toHaveLength(0);

    const other = await createUser(app, 'designer02', ['designer']);
    const otherCookie = await loginAs(app, other);
    expect((await api(app, 'GET', `/api/orders/${orderId}`, otherCookie)).statusCode).toBe(403);
    expect((await api(app, 'GET', '/api/orders', otherCookie)).json().total).toBe(0);
    expect((await api(app, 'GET', '/api/customers', otherCookie)).statusCode).toBe(403);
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

    const pmCookie = await loginAs(app, admin);
    const pmEdit = await api(app, 'PUT', `/api/orders/${orderId}`, pmCookie, {
      costAmountCents: 800000,
    });
    expect(pmEdit.statusCode).toBe(200);
    expect(pmEdit.json().order.costAmountCents).toBe(800000);

    // 备注里有客户信息，设计师看不到
    const asDesigner = await api(app, 'GET', `/api/orders/${orderId}`, await loginAs(app, designer));
    expect(asDesigner.json().order.remark).toBeNull();
  });

  it('列表：销售只看自己的订单，可按状态和超期筛选', async () => {
    const salesCookie = await loginAs(app, sales1);
    const own = await api(app, 'GET', '/api/orders', salesCookie);
    expect(own.json().total).toBe(1);
    expect(own.json().items[0].stageName).toBe('Layout 前数据确认');

    const otherCookie = await loginAs(app, sales2);
    expect((await api(app, 'GET', '/api/orders', otherCookie)).json().total).toBe(0);

    const pmCookie = await loginAs(app, admin);
    const inProgress = await api(app, 'GET', '/api/orders?status=in_progress', pmCookie);
    expect(inProgress.json().total).toBe(1);
    const overdue = await api(app, 'GET', '/api/orders?overdue=true', pmCookie);
    expect(overdue.json().total).toBe(0);
    const keyword = await api(app, 'GET', '/api/orders?keyword=电机', pmCookie);
    expect(keyword.json().total).toBe(1);
  });

  it('挂起后记住原状态，恢复后回到原状态', async () => {
    const cookie = await loginAs(app, admin);
    const suspended = await api(app, 'POST', `/api/orders/${orderId}/suspend`, cookie, {
      reason: '等待客户补充结构图',
    });
    expect(suspended.statusCode).toBe(200);
    expect(suspended.json().order.status).toBe('suspended');
    expect(suspended.json().order.resumeStatus).toBe('in_progress');

    // 设计师看得到订单已挂起，但看不到原因
    const asDesigner = await api(app, 'GET', `/api/orders/${orderId}`, await loginAs(app, designer));
    expect(asDesigner.json().order.status).toBe('suspended');
    expect(asDesigner.json().order.suspendReason).toBeNull();

    const resumed = await api(app, 'POST', `/api/orders/${orderId}/resume`, cookie);
    expect(resumed.json().order.status).toBe('in_progress');
    expect(resumed.json().order.resumeStatus).toBeNull();
  });

  it('有未结束订单的客户不能删除', async () => {
    const cookie = await loginAs(app, admin);
    const res = await api(app, 'DELETE', '/api/customers/1', cookie);
    expect(res.statusCode).toBe(409);
  });

  it('销售不能取消订单，管理员可以；取消后不能再修改', async () => {
    const salesCookie = await loginAs(app, sales1);
    const denied = await api(app, 'POST', `/api/orders/${orderId}/cancel`, salesCookie, {
      reason: '客户取消项目',
    });
    expect(denied.statusCode).toBe(403);

    const adminCookie = await loginAs(app, admin);
    const cancelled = await api(app, 'POST', `/api/orders/${orderId}/cancel`, adminCookie, {
      reason: '客户取消项目',
    });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json().order.status).toBe('cancelled');

    const edit = await api(app, 'PUT', `/api/orders/${orderId}`, adminCookie, { remark: '改不了' });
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
