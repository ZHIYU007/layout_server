import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, todayStr } from '../src/core/datetime.js';
import { files } from '../src/db/schema/index.js';
import { api, createTestApp, createUser, loginAs, upload, type TestUser } from './helpers.js';

const ADMIN_PASSWORD = 'Test@123456';

let app: FastifyInstance;
let cleanup: () => Promise<void>;
let admin: TestUser;
let sales: TestUser;
let reviewer: TestUser;
let designer: TestUser;
let adminCookie: string;
let salesCookie: string;
let reviewerCookie: string;
let designerCookie: string;

let uploadSeq = 0;

/** 新建订单；默认提交并派单 */
async function createOrder(extra: Record<string, unknown> = {}, assigned = true): Promise<number> {
  const created = await api(app, 'POST', '/api/orders', adminCookie, {
    customerId: 1,
    projectName: '项目',
    boardName: '板卡',
    ...extra,
  });
  if (created.statusCode !== 201) throw new Error(created.body);
  const id = created.json().order.id as number;
  if (!assigned) return id;

  await api(app, 'POST', `/api/orders/${id}/submit`, adminCookie);
  const assignedRes = await api(app, 'POST', `/api/orders/${id}/assign`, adminCookie, {
    designerId: designer.id,
    pmOwnerId: admin.id,
    reviewerId: reviewer.id,
  });
  if (assignedRes.statusCode !== 200) throw new Error(assignedRes.body);
  return id;
}

const start = (orderId: number, seq: number, cookie = adminCookie) =>
  api(app, 'POST', `/api/orders/${orderId}/stages/${seq}/start`, cookie, {});
const review = (orderId: number, seq: number, body: unknown = { decision: 'approved' }) =>
  api(app, 'POST', `/api/orders/${orderId}/stages/${seq}/review`, reviewerCookie, body);
const confirm = (orderId: number, seq: number) =>
  api(app, 'POST', `/api/orders/${orderId}/stages/${seq}/confirm`, adminCookie, {
    decision: 'confirmed',
    customerName: '张工',
    channel: 'phone',
  });

/** 上传一份交付物并提交 */
async function submit(orderId: number, seq: number, cookie = adminCookie, body: unknown = {}) {
  const uploaded = await upload(
    app,
    `/api/orders/${orderId}/files`,
    cookie,
    { category: 'deliverable', stageSeq: String(seq) },
    [{ name: `环节${seq}-${++uploadSeq}.txt`, content: `内容-${uploadSeq}` }],
  );
  if (uploaded.statusCode !== 201) throw new Error(uploaded.body);
  return api(app, 'POST', `/api/orders/${orderId}/stages/${seq}/submit`, cookie, body);
}

/** 把一个环节走完：开始、提交、审核通过，需要客户确认的再代录确认 */
async function complete(orderId: number, seq: number) {
  expect((await start(orderId, seq)).statusCode).toBe(200);
  expect((await submit(orderId, seq)).statusCode).toBe(200);
  expect((await review(orderId, seq)).statusCode).toBe(200);
  if ((await stageOf(orderId, seq)).stage.status === 'pending_confirm') {
    expect((await confirm(orderId, seq)).statusCode).toBe(200);
  }
}

interface StageDetail {
  stage: {
    seq: number;
    status: string;
    plannedDate: string | null;
    completedAt: string | null;
  };
  findings: { id: number; content: string; visibility: string; status: string }[];
}

async function stageOf(orderId: number, seq: number, cookie = adminCookie) {
  const res = await api(app, 'GET', `/api/orders/${orderId}/stages`, cookie);
  if (res.statusCode !== 200) throw new Error(res.body);
  const item = (res.json().items as StageDetail[]).find((entry) => entry.stage.seq === seq);
  if (!item) throw new Error(`找不到环节 ${seq}`);
  return item;
}

interface ChangeItem {
  seq: number;
  type: string;
  description: string;
  newPromisedDate: string | null;
  open: boolean;
  stages: { seq: number; status: string }[];
  attachments: { id: number }[];
}

async function changes(orderId: number, cookie = adminCookie) {
  const res = await api(app, 'GET', `/api/orders/${orderId}/changes`, cookie);
  if (res.statusCode !== 200) throw new Error(res.body);
  return res.json().items as ChangeItem[];
}

const registerChange = (orderId: number, body: unknown, cookie = adminCookie) =>
  api(app, 'POST', `/api/orders/${orderId}/changes`, cookie, body);

beforeAll(async () => {
  ({ app, cleanup } = await createTestApp({ adminPassword: ADMIN_PASSWORD }));
  admin = await createUser(app, 'admin01', ['admin'], ADMIN_PASSWORD);
  sales = await createUser(app, 'sales01', ['sales']);
  reviewer = await createUser(app, 'reviewer01', ['reviewer']);
  designer = await createUser(app, 'designer01', ['designer']);
  adminCookie = await loginAs(app, admin);
  salesCookie = await loginAs(app, sales);
  reviewerCookie = await loginAs(app, reviewer);
  designerCookie = await loginAs(app, designer);

  await api(app, 'POST', '/api/customers', adminCookie, { name: '客户A', salesOwnerId: sales.id });
  await api(app, 'POST', '/api/customers', adminCookie, { name: '客户B', salesOwnerId: sales.id });
});

afterAll(async () => {
  await cleanup();
});

describe('变更单', () => {
  it('管理员登记变更：已完成的环节回到整改中，挂一条对设计师可见的意见', async () => {
    const orderId = await createOrder({ promisedDate: '2099-06-30' });
    await complete(orderId, 2);
    expect((await start(orderId, 3, designerCookie)).statusCode).toBe(200);
    expect((await stageOf(orderId, 2)).stage.status).toBe('completed');

    const shot = await upload(
      app,
      `/api/orders/${orderId}/files`,
      adminCookie,
      { category: 'attachment' },
      [{ name: '新原理图.pdf', content: 'rev B' }],
    );
    const shotId = shot.json().files[0].id as number;

    const res = await registerChange(orderId, {
      type: 'schematic',
      description: '原理图升版 B，U3 换成 QFN-48',
      stageSeqs: [2],
      newPromisedDate: '2099-07-15',
      attachmentFileIds: [shotId],
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().order.promisedDate).toBe('2099-07-15');
    expect(res.json().openChangeCount).toBe(1);
    expect(res.json().openChangeWithoutNewDate).toBe(0);
    const reopened = res.json().stages.find((s: { seq: number }) => s.seq === 2);
    expect(reopened.status).toBe('rework');
    expect(reopened.completedAt).toBeNull();

    const detail = await stageOf(orderId, 2);
    expect(detail.findings).toHaveLength(1);
    expect(detail.findings[0].visibility).toBe('designer');
    expect(detail.findings[0].content).toContain('按变更 #1 调整');
    // 计划日期从今天起重新排，后面的环节顺延
    expect(detail.stage.plannedDate! > todayStr()).toBe(true);
    const next = await stageOf(orderId, 3);
    expect(next.stage.plannedDate! > detail.stage.plannedDate!).toBe(true);

    const timeline = await api(app, 'GET', `/api/orders/${orderId}/timeline`, adminCookie);
    const actions = timeline.json().items.map((item: { action: string }) => item.action);
    expect(actions).toContain('reopen');
    expect(actions).toContain('change');

    const list = await changes(orderId);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      seq: 1,
      type: 'schematic',
      open: true,
      newPromisedDate: '2099-07-15',
    });
    expect(list[0].stages.map((stage) => stage.seq)).toEqual([2]);
    expect(list[0].attachments.map((file) => file.id)).toEqual([shotId]);

    // 设计师看得到变更内容和附件
    const asDesigner = await changes(orderId, designerCookie);
    expect(asDesigner[0].description).toBe('原理图升版 B，U3 换成 QFN-48');
    expect(asDesigner[0].attachments).toHaveLength(1);
    // 附件已关联到变更单，不能删除
    expect((await api(app, 'DELETE', `/api/files/${shotId}`, adminCookie)).statusCode).toBe(400);

    const orders = await api(app, 'GET', '/api/orders?changed=true', adminCookie);
    expect(orders.json().items.some((order: { id: number }) => order.id === orderId)).toBe(true);
  });

  it('整改说明填写、重新提交、环节再次完成后，变更才算完成', async () => {
    const orderId = await createOrder({ promisedDate: '2099-06-30' });
    await complete(orderId, 2);
    const registered = await registerChange(orderId, {
      type: 'requirement',
      description: '板框改为 120×80',
      stageSeqs: [2],
    });
    expect(registered.statusCode).toBe(200);

    // 意见没处理不能重新提交
    expect((await submit(orderId, 2)).statusCode).toBe(400);

    const finding = (await stageOf(orderId, 2)).findings[0];
    const resolved = await api(app, 'PUT', `/api/findings/${finding.id}/resolve`, adminCookie, {
      resolutionNote: '已按新板框调整',
    });
    expect(resolved.statusCode).toBe(200);

    const resubmitted = await submit(orderId, 2);
    expect(resubmitted.statusCode, resubmitted.body).toBe(200);
    // 通过前所有意见都要关闭
    const closed = await api(app, 'PUT', `/api/findings/${finding.id}/close`, reviewerCookie);
    expect(closed.statusCode).toBe(200);
    expect((await review(orderId, 2)).statusCode).toBe(200);
    expect((await stageOf(orderId, 2)).stage.status).toBe('completed');
    expect((await changes(orderId))[0].open).toBe(false);

    const detail = await api(app, 'GET', `/api/orders/${orderId}`, adminCookie);
    expect(detail.json().openChangeCount).toBe(0);
    const orders = await api(app, 'GET', '/api/orders?changed=true', adminCookie);
    expect(orders.json().items.some((order: { id: number }) => order.id === orderId)).toBe(false);
  });

  it('只有管理员能登记变更', async () => {
    const orderId = await createOrder({ promisedDate: '2099-06-30' });
    await complete(orderId, 2);
    const body = { type: 'other', description: 'x', stageSeqs: [2] };
    expect((await registerChange(orderId, body, salesCookie)).statusCode).toBe(403);
    expect((await registerChange(orderId, body, reviewerCookie)).statusCode).toBe(403);
    expect((await registerChange(orderId, body, designerCookie)).statusCode).toBe(403);
  });

  it('进行中的环节不能重开；待派单和已完成的订单不能登记变更', async () => {
    const inProgress = await createOrder({ promisedDate: '2099-06-30' });
    await start(inProgress, 2);
    const res = await registerChange(inProgress, {
      type: 'other',
      description: 'x',
      stageSeqs: [2],
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toContain('不能重开');

    const pendingAssign = await createOrder({}, false);
    const pending = await registerChange(pendingAssign, {
      type: 'other',
      description: 'x',
      stageSeqs: [],
    });
    expect(pending.statusCode).toBe(400);

    const done = await createOrder({ promisedDate: '2099-06-30' });
    for (const seq of [2, 3, 4, 5]) await complete(done, seq);
    const detail = await api(app, 'GET', `/api/orders/${done}`, adminCookie);
    expect(detail.json().order.status).toBe('completed');
    const completed = await registerChange(done, {
      type: 'other',
      description: 'x',
      stageSeqs: [2],
    });
    expect(completed.statusCode).toBe(400);
    expect(completed.json().error.message).toContain('新建订单');
  });

  it('没填新交期、重排后晚于交期时给出提醒', async () => {
    const promisedDate = addDays(todayStr(), 5);
    const orderId = await createOrder({ promisedDate });
    await complete(orderId, 2);
    const res = await registerChange(orderId, {
      type: 'schematic',
      description: '原理图升版',
      stageSeqs: [2],
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().order.promisedDate).toBe(promisedDate);
    expect(res.json().openChangeWithoutNewDate).toBe(1);
    expect(res.json().warnings.join('|')).toContain('未填写新交期');
    expect(res.json().warnings.join('|')).toContain('晚于承诺交期');
  });

  it('待客户确认的环节也能重开', async () => {
    const orderId = await createOrder({ promisedDate: '2099-06-30' });
    await complete(orderId, 2);
    await start(orderId, 3);
    expect((await submit(orderId, 3)).statusCode).toBe(200);
    expect((await review(orderId, 3)).statusCode).toBe(200);
    expect((await stageOf(orderId, 3)).stage.status).toBe('pending_confirm');

    const res = await registerChange(orderId, {
      type: 'requirement',
      description: '接口位置调整',
      stageSeqs: [3],
    });
    expect(res.statusCode).toBe(200);
    expect((await stageOf(orderId, 3)).stage.status).toBe('rework');
  });
});

describe('关联订单', () => {
  it('新订单可以关联同一客户的原订单，双方详情互相显示', async () => {
    const original = await createOrder({ promisedDate: '2099-06-30' });
    const created = await api(app, 'POST', '/api/orders', salesCookie, {
      customerId: 1,
      projectName: '项目',
      boardName: '板卡',
      relatedOrderId: original,
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().order.id as number;
    expect(created.json().relatedOrder).toMatchObject({ id: original, accessible: true });
    expect(created.json().relatedFrom).toEqual([]);

    const originalDetail = await api(app, 'GET', `/api/orders/${original}`, adminCookie);
    expect(originalDetail.json().relatedFrom.map((order: { id: number }) => order.id)).toEqual([id]);

    const otherCustomer = await api(app, 'POST', '/api/orders', adminCookie, {
      customerId: 2,
      projectName: 'x',
      boardName: 'y',
      relatedOrderId: original,
    });
    expect(otherCustomer.statusCode).toBe(400);

    // 关联关系创建后不能改
    const edit = await api(app, 'PUT', `/api/orders/${id}`, adminCookie, { relatedOrderId: null });
    expect(edit.statusCode).toBe(200);
    expect(edit.json().relatedOrder.id).toBe(original);
  });

  it('把原订单的最新文件复制为新订单的输入资料', async () => {
    const original = await createOrder({ promisedDate: '2099-06-30' });
    const input = await upload(
      app,
      `/api/orders/${original}/files`,
      salesCookie,
      { category: 'input' },
      [{ name: '原理图.pdf', content: 'schematic rev B' }],
    );
    const inputId = input.json().files[0].id as number;
    await start(original, 2);
    const deliverable = await upload(
      app,
      `/api/orders/${original}/files`,
      adminCookie,
      { category: 'deliverable', stageSeq: '2' },
      [{ name: '输入核对表.xlsx', content: 'checklist' }],
    );
    const deliverableId = deliverable.json().files[0].id as number;
    const evidence = await upload(
      app,
      `/api/orders/${original}/files`,
      adminCookie,
      { category: 'evidence' },
      [{ name: '邮件.png', content: 'png' }],
    );
    const evidenceId = evidence.json().files[0].id as number;

    const target = (
      await api(app, 'POST', '/api/orders', adminCookie, {
        customerId: 1,
        projectName: '项目',
        boardName: '板卡',
        relatedOrderId: original,
      })
    ).json().order.id as number;
    const targetOrderNo = (
      await api(app, 'GET', `/api/orders/${target}`, adminCookie)
    ).json().order.orderNo as string;

    const copiedIds: number[] = [];
    for (const [fileId, source] of [
      [inputId, input],
      [deliverableId, deliverable],
    ] as const) {
      const copied = await api(app, 'POST', `/api/orders/${target}/files/copy`, adminCookie, {
        sourceOrderId: original,
        fileId,
      });
      expect(copied.statusCode).toBe(201);
      expect(copied.json().file.category).toBe('input');
      expect(copied.json().file.stageSeq).toBeNull();
      expect(copied.json().file.sha256).toBe(source.json().files[0].sha256);
      copiedIds.push(copied.json().file.id as number);
    }

    const filesRes = await api(app, 'GET', `/api/orders/${target}/files`, adminCookie);
    expect(
      filesRes.json().items.map((file: { originalName: string }) => file.originalName).sort(),
    ).toEqual(['原理图.pdf', '输入核对表.xlsx'].sort());
    // 物理文件落在新订单自己的目录下，不与原订单共用
    const stored = app.db.select().from(files).where(eq(files.id, copiedIds[0]!)).get();
    expect(stored?.storageKey.startsWith(`orders/${targetOrderNo}/order/`)).toBe(true);

    // 内容相同的文件已经复制过：重复调用返回同一份
    const again = await api(app, 'POST', `/api/orders/${target}/files/copy`, adminCookie, {
      sourceOrderId: original,
      fileId: inputId,
    });
    expect(again.json().file.id).toBe(copiedIds[0]);

    // 确认凭证不能复制；设计师不能复制
    expect(
      (
        await api(app, 'POST', `/api/orders/${target}/files/copy`, adminCookie, {
          sourceOrderId: original,
          fileId: evidenceId,
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await api(app, 'POST', `/api/orders/${target}/files/copy`, designerCookie, {
          sourceOrderId: original,
          fileId: inputId,
        })
      ).statusCode,
    ).toBe(403);
  });
});
