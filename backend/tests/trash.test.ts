import { eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  auditLogs,
  files,
  notifications,
  orderChanges,
  orderChangeStages,
  orderStages,
  permissions,
  reviewFindings,
  reviews,
  rolePermissions,
  roles,
  stageHistories,
  stageSubmissions,
} from '../src/db/schema/index.js';
import { api, createTestApp, createUser, loginAs, upload, type TestUser } from './helpers.js';

const ADMIN_PASSWORD = 'Test@123456';

let app: FastifyInstance;
let admin: TestUser;
let sales1: TestUser;
let sales2: TestUser;
let reviewer: TestUser;
let designer: TestUser;
let adminCookie: string;
let salesCookie: string;
let reviewerCookie: string;

let cleanup: () => Promise<void>;

interface OrderRef {
  id: number;
  orderNo: string;
}

/** 进行中的订单：已提交、已派单 */
let inProgress: OrderRef;
/** 草稿 */
let draft: OrderRef;
/** 做过环节、审核、变更的订单，彻底删除时用 */
let withRecords: OrderRef;

async function createOrder(body: Record<string, unknown>): Promise<OrderRef> {
  const res = await api(app, 'POST', '/api/orders', salesCookie, {
    customerId: 1,
    projectName: '电机驱动',
    boardName: '电机驱动板',
    ...body,
  });
  expect(res.statusCode).toBe(201);
  return res.json().order as OrderRef;
}

async function assign(orderId: number): Promise<void> {
  const res = await api(app, 'POST', `/api/orders/${orderId}/assign`, adminCookie, {
    designerId: designer.id,
    pmOwnerId: admin.id,
    reviewerId: reviewer.id,
  });
  expect(res.statusCode).toBe(200);
}

const stageRows = (orderId: number) =>
  app.db.select().from(orderStages).where(eq(orderStages.orderId, orderId)).all();
const historyRows = (orderId: number) =>
  app.db.select().from(stageHistories).where(eq(stageHistories.orderId, orderId)).all();
const fileRows = (orderId: number) =>
  app.db.select().from(files).where(eq(files.orderId, orderId)).all();
const changeRows = (orderId: number) =>
  app.db.select().from(orderChanges).where(eq(orderChanges.orderId, orderId)).all();
const linkRows = (orderId: number) =>
  app.db
    .select()
    .from(notifications)
    .where(eq(notifications.linkUrl, `/orders/${orderId}`))
    .all();
const submissionRows = (stageIds: number[]) =>
  app.db
    .select()
    .from(stageSubmissions)
    .where(inArray(stageSubmissions.orderStageId, stageIds))
    .all();
const reviewRows = (stageIds: number[]) =>
  app.db.select().from(reviews).where(inArray(reviews.orderStageId, stageIds)).all();
const findingRows = (stageIds: number[]) =>
  app.db
    .select()
    .from(reviewFindings)
    .where(inArray(reviewFindings.orderStageId, stageIds))
    .all();
const changeStageRows = (stageIds: number[]) =>
  app.db
    .select()
    .from(orderChangeStages)
    .where(inArray(orderChangeStages.orderStageId, stageIds))
    .all();

const idsOf = (rows: { id: number }[]) => rows.map((row) => row.id);

beforeAll(async () => {
  ({ app, cleanup } = await createTestApp({ adminPassword: ADMIN_PASSWORD }));
  // 种子管理员处于"首次登录必须改密"状态，这里另建一个已可用的管理员
  admin = await createUser(app, 'admin01', ['admin'], ADMIN_PASSWORD);
  sales1 = await createUser(app, 'sales01', ['sales']);
  sales2 = await createUser(app, 'sales02', ['sales']);
  reviewer = await createUser(app, 'reviewer01', ['reviewer']);
  designer = await createUser(app, 'designer01', ['designer']);
  adminCookie = await loginAs(app, admin);
  salesCookie = await loginAs(app, sales1);
  reviewerCookie = await loginAs(app, reviewer);

  await api(app, 'POST', '/api/customers', adminCookie, { name: '客户A', salesOwnerId: sales1.id });
  await api(app, 'POST', '/api/customers', adminCookie, { name: '客户B', salesOwnerId: sales2.id });

  inProgress = await createOrder({ boardName: '进行中的板卡' });
  draft = await createOrder({ boardName: '草稿板卡' });
  withRecords = await createOrder({ boardName: '有记录的板卡' });
  for (const order of [inProgress, withRecords]) {
    expect((await api(app, 'POST', `/api/orders/${order.id}/submit`, salesCookie)).statusCode).toBe(200);
    await assign(order.id);
  }
});

afterAll(async () => {
  await cleanup();
});

describe('订单回收站', () => {
  it('取消后的订单进入回收站：管理员的列表里不再显示，其他角色照常显示', async () => {
    const cancelled = await api(app, 'POST', `/api/orders/${inProgress.id}/cancel`, adminCookie, {
      reason: '客户取消项目',
    });
    expect(cancelled.statusCode).toBe(200);

    const adminList = await api(app, 'GET', '/api/orders', adminCookie);
    expect(adminList.json().total).toBe(2);
    expect(
      adminList.json().items
        .map((item: { id: number }) => item.id)
        .sort((a: number, b: number) => a - b),
    ).toEqual([draft.id, withRecords.id].sort((a, b) => a - b));
    expect((await api(app, 'GET', '/api/orders?status=cancelled', adminCookie)).json().total).toBe(0);

    // 销售、审核人、设计师没有回收站，列表照旧
    expect((await api(app, 'GET', '/api/orders', salesCookie)).json().total).toBe(3);
    expect((await api(app, 'GET', '/api/orders', await loginAs(app, reviewer))).json().total).toBe(2);
    expect((await api(app, 'GET', '/api/orders', await loginAs(app, designer))).json().total).toBe(2);

    const trash = await api(app, 'GET', '/api/orders/trash', adminCookie);
    expect(trash.statusCode).toBe(200);
    expect(trash.json().total).toBe(1);
    const item = trash.json().items[0];
    expect(item.id).toBe(inProgress.id);
    expect(item.orderNo).toBe(inProgress.orderNo);
    expect(item.customerName).toBe('客户A');
    expect(item.salesOwnerName).toBe('sales01');
    expect(item.designerName).toBe('designer01');
    expect(item.cancelReason).toBe('客户取消项目');
    expect(item.cancelledByName).toBe('admin01');
    expect(typeof item.cancelledAt).toBe('string');

    expect((await api(app, 'GET', '/api/orders/trash', salesCookie)).statusCode).toBe(403);
    expect((await api(app, 'GET', '/api/orders/trash', await loginAs(app, designer))).statusCode).toBe(403);
  });

  it('回收站可按关键词搜索，只列已取消的订单', async () => {
    const hit = await api(app, 'GET', '/api/orders/trash?keyword=进行中', adminCookie);
    expect(hit.json().total).toBe(1);
    const miss = await api(app, 'GET', '/api/orders/trash?keyword=草稿', adminCookie);
    expect(miss.json().total).toBe(0);
  });

  it('恢复：回到取消前的状态，清空取消原因，时间轴留下记录', async () => {
    const restored = await api(app, 'POST', `/api/orders/${inProgress.id}/restore`, adminCookie);
    expect(restored.statusCode).toBe(200);
    expect(restored.json().order.status).toBe('in_progress');
    expect(restored.json().order.cancelReason).toBeNull();

    const timeline = await api(app, 'GET', `/api/orders/${inProgress.id}/timeline`, adminCookie);
    expect(timeline.json().items[0]).toMatchObject({
      action: 'restore',
      fromStatus: 'cancelled',
      toStatus: 'in_progress',
    });

    expect((await api(app, 'GET', '/api/orders', adminCookie)).json().total).toBe(3);
    expect((await api(app, 'GET', '/api/orders/trash', adminCookie)).json().total).toBe(0);

    // 没取消的订单不能恢复；没有取消权限的人不能恢复
    expect((await api(app, 'POST', `/api/orders/${inProgress.id}/restore`, adminCookie)).statusCode).toBe(400);
    expect((await api(app, 'POST', `/api/orders/${draft.id}/restore`, salesCookie)).statusCode).toBe(403);
  });

  it('挂起后取消再恢复：回到已挂起，并记住挂起前的状态', async () => {
    const suspended = await api(app, 'POST', `/api/orders/${inProgress.id}/suspend`, adminCookie, {
      reason: '等客户补资料',
    });
    expect(suspended.json().order.status).toBe('suspended');
    await api(app, 'POST', `/api/orders/${inProgress.id}/cancel`, adminCookie, {
      reason: '客户取消项目',
    });

    const restored = await api(app, 'POST', `/api/orders/${inProgress.id}/restore`, adminCookie);
    expect(restored.json().order.status).toBe('suspended');
    expect(restored.json().order.resumeStatus).toBe('in_progress');

    const resumed = await api(app, 'POST', `/api/orders/${inProgress.id}/resume`, adminCookie);
    expect(resumed.json().order.status).toBe('in_progress');

    // 留回回收站，后面的用例还要用
    await api(app, 'POST', `/api/orders/${inProgress.id}/cancel`, adminCookie, {
      reason: '客户取消项目',
    });
  });

  it('彻底删除：只删回收站里的订单，环节、审核、变更、文件和通知一并删除', async () => {
    const id = withRecords.id;
    // 环节 1：开始、上传交付物、提交、审核通过
    expect((await api(app, 'POST', `/api/orders/${id}/stages/2/start`, adminCookie, {})).statusCode).toBe(200);
    const uploaded = await upload(
      app,
      `/api/orders/${id}/files`,
      adminCookie,
      { category: 'deliverable', stageSeq: '2' },
      [{ name: '输入核对表.xlsx', content: 'xlsx' }],
    );
    expect(uploaded.statusCode).toBe(201);
    expect(
      (await api(app, 'POST', `/api/orders/${id}/stages/2/submit`, adminCookie, { submitNote: '已核对' }))
        .statusCode,
    ).toBe(200);
    expect(
      (await api(app, 'POST', `/api/orders/${id}/stages/2/review`, reviewerCookie, { decision: 'approved', comment: '通过' }))
        .statusCode,
    ).toBe(200);
    // 登记变更：环节 1 重开；再提一条意见
    const changed = await api(app, 'POST', `/api/orders/${id}/changes`, adminCookie, {
      type: 'schematic',
      description: '原理图升版 B',
      stageSeqs: [2],
    });
    expect(changed.statusCode).toBe(200);
    const stageId = stageRows(id).find((row) => row.seq === 2)!.id;
    expect(
      (await api(app, 'POST', `/api/stages/${stageId}/findings`, reviewerCookie, { severity: 'minor', content: '丝印重叠' }))
        .statusCode,
    ).toBe(201);

    // 各类记录都确实存在，删除才有意义
    const stageIds = idsOf(stageRows(id));
    expect(stageIds).toHaveLength(4);
    expect(submissionRows(stageIds).length).toBeGreaterThan(0);
    expect(reviewRows(stageIds).length).toBeGreaterThan(0);
    expect(findingRows(stageIds).length).toBeGreaterThan(0);
    expect(changeRows(id)).toHaveLength(1);
    expect(changeStageRows(stageIds)).toHaveLength(1);
    expect(fileRows(id).length).toBeGreaterThan(0);
    expect(historyRows(id).length).toBeGreaterThan(0);
    expect(linkRows(id).length).toBeGreaterThan(0);
    const keys = fileRows(id).map((row) => row.storageKey);
    for (const key of keys) expect(await app.storage.exists(key)).toBe(true);

    // 没取消的订单不能彻底删除；没有权限的人不能彻底删除
    expect((await api(app, 'DELETE', `/api/orders/${id}`, adminCookie)).statusCode).toBe(400);
    expect((await api(app, 'DELETE', `/api/orders/${id}`, salesCookie)).statusCode).toBe(403);

    await api(app, 'POST', `/api/orders/${id}/cancel`, adminCookie, { reason: '客户取消项目' });
    const purged = await api(app, 'DELETE', `/api/orders/${id}`, adminCookie);
    expect(purged.statusCode).toBe(200);
    expect(purged.json()).toEqual({ ok: true });

    expect((await api(app, 'GET', `/api/orders/${id}`, adminCookie)).statusCode).toBe(404);
    expect(stageRows(id)).toHaveLength(0);
    expect(submissionRows(stageIds)).toHaveLength(0);
    expect(reviewRows(stageIds)).toHaveLength(0);
    expect(findingRows(stageIds)).toHaveLength(0);
    expect(changeRows(id)).toHaveLength(0);
    expect(changeStageRows(stageIds)).toHaveLength(0);
    expect(fileRows(id)).toHaveLength(0);
    expect(historyRows(id)).toHaveLength(0);
    expect(linkRows(id)).toHaveLength(0);
    for (const key of keys) expect(await app.storage.exists(key)).toBe(false);
    expect(await app.storage.exists(`orders/${withRecords.orderNo}`)).toBe(false);

    // 操作日志留着
    const audit = app.db.select().from(auditLogs).where(eq(auditLogs.action, 'order.purge')).all();
    expect(audit).toHaveLength(1);
    expect(audit[0].entityId).toBe(id);

    const trash = await api(app, 'GET', '/api/orders/trash', adminCookie);
    expect(trash.json().total).toBe(1);
    expect(trash.json().items[0].id).toBe(inProgress.id);
  });

  it('被改版订单关联的订单不能彻底删除', async () => {
    const revision = await createOrder({ boardName: '改版板卡', relatedOrderId: inProgress.id });
    expect(
      (await api(app, 'POST', `/api/orders/${revision.id}/cancel`, adminCookie, { reason: '改版取消' }))
        .statusCode,
    ).toBe(200);

    const blocked = await api(app, 'DELETE', `/api/orders/${inProgress.id}`, adminCookie);
    expect(blocked.statusCode).toBe(400);
    expect(blocked.json().error.message).toContain(revision.orderNo);
    expect((await api(app, 'GET', `/api/orders/${inProgress.id}`, adminCookie)).statusCode).toBe(200);

    // 改版订单本身没有被别人关联，可以删
    expect((await api(app, 'DELETE', `/api/orders/${revision.id}`, adminCookie)).statusCode).toBe(200);
    const trash = await api(app, 'GET', '/api/orders/trash', adminCookie);
    expect(trash.json().total).toBe(1);
    expect(trash.json().items[0].id).toBe(inProgress.id);
  });

  it('有取消权限的非管理员：只看得到自己范围内的订单，只能恢复还没开始的', async () => {
    // 角色权限平时由管理员在界面维护，这里直接给销售角色加上"取消订单"
    const salesRole = app.db.select().from(roles).where(eq(roles.code, 'sales')).get();
    const cancelPerm = app.db
      .select()
      .from(permissions)
      .where(eq(permissions.code, 'order:cancel'))
      .get();
    app.db
      .insert(rolePermissions)
      .values({ roleId: salesRole!.id, permissionId: cancelPerm!.id })
      .run();

    const ownDraft = await createOrder({ boardName: '销售的草稿板卡' });
    await api(app, 'POST', `/api/orders/${ownDraft.id}/cancel`, adminCookie, { reason: '客户暂缓' });

    // 销售自己的列表里也不再显示已取消的订单
    const own = await api(app, 'GET', '/api/orders', salesCookie);
    const ownIds = own.json().items.map((item: { id: number }) => item.id);
    expect(ownIds).not.toContain(ownDraft.id);
    expect(ownIds).not.toContain(inProgress.id);

    const trash = await api(app, 'GET', '/api/orders/trash', salesCookie);
    expect(trash.statusCode).toBe(200);
    expect(trash.json().items.map((item: { id: number }) => item.id).sort((a: number, b: number) => a - b))
      .toEqual([inProgress.id, ownDraft.id].sort((a, b) => a - b));

    // 另一个销售看不到别人的回收站内容
    const other = await api(app, 'GET', '/api/orders/trash', await loginAs(app, sales2));
    expect(other.json().total).toBe(0);

    // 草稿可以恢复；已开始的订单只有管理员能恢复
    const restored = await api(app, 'POST', `/api/orders/${ownDraft.id}/restore`, salesCookie);
    expect(restored.statusCode).toBe(200);
    expect(restored.json().order.status).toBe('draft');
    expect((await api(app, 'POST', `/api/orders/${inProgress.id}/restore`, salesCookie)).statusCode).toBe(403);

    // 彻底删除需要单独的权限
    expect((await api(app, 'DELETE', `/api/orders/${inProgress.id}`, salesCookie)).statusCode).toBe(403);
  });
});
