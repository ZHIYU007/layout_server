import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { notifications } from '../src/db/schema/index.js';
import { api, createTestApp, createUser, loginAs, upload, type TestUser } from './helpers.js';

const ADMIN_PASSWORD = 'Test@123456';

let app: FastifyInstance;
let admin: TestUser;
let sales: TestUser;
let reviewer1: TestUser;
let reviewer2: TestUser;
let adminCookie: string;
let salesCookie: string;
let reviewer1Cookie: string;
let reviewer2Cookie: string;
let vendorId: number;
let orderA: number;
let orderB: number;
let orderC: number;

async function createAssignedOrder(extra: Record<string, unknown>): Promise<number> {
  const created = await api(app, 'POST', '/api/orders', adminCookie, {
    customerId: 1,
    projectName: '项目',
    boardName: '板卡',
    ...extra,
  });
  if (created.statusCode !== 201) throw new Error(created.body);
  const id = created.json().order.id;

  await api(app, 'POST', `/api/orders/${id}/submit`, adminCookie);
  const assigned = await api(app, 'POST', `/api/orders/${id}/assign`, adminCookie, {
    vendorId,
    pmOwnerId: admin.id,
    reviewerId: reviewer1.id,
    routingNeedsCustomerConfirm: extra.routingNeedsCustomerConfirm === true,
  });
  if (assigned.statusCode !== 200) throw new Error(assigned.body);
  return id;
}

async function stages(orderId: number) {
  const res = await api(app, 'GET', `/api/orders/${orderId}/stages`, adminCookie);
  return res.json().items;
}

const start = (orderId: number, seq: number, cookie = adminCookie) =>
  api(app, 'POST', `/api/orders/${orderId}/stages/${seq}/start`, cookie, {});
const skip = (orderId: number, seq: number, body: unknown, cookie = adminCookie) =>
  api(app, 'POST', `/api/orders/${orderId}/stages/${seq}/skip`, cookie, body);
const review = (orderId: number, seq: number, body: unknown, cookie = reviewer1Cookie) =>
  api(app, 'POST', `/api/orders/${orderId}/stages/${seq}/review`, cookie, body);
const confirm = (orderId: number, seq: number, body: unknown, cookie = adminCookie) =>
  api(app, 'POST', `/api/orders/${orderId}/stages/${seq}/confirm`, cookie, body);

let uploadSeq = 0;

async function uploadFile(
  orderId: number,
  seq: number,
  cookie: string,
  category: string,
  name: string,
) {
  const res = await upload(
    app,
    `/api/orders/${orderId}/files`,
    cookie,
    { category, stageSeq: String(seq) },
    [{ name, content: `内容-${++uploadSeq}` }],
  );
  if (res.statusCode !== 201) throw new Error(res.body);
  return res.json().files[0];
}

/** 提交前先上传一份交付物 */
const submit = async (orderId: number, seq: number, body: unknown = {}, cookie = adminCookie) => {
  await uploadFile(orderId, seq, cookie, 'deliverable', `环节${seq}-${++uploadSeq}.txt`);
  return api(app, 'POST', `/api/orders/${orderId}/stages/${seq}/submit`, cookie, body);
};

let cleanup: () => Promise<void>;

beforeAll(async () => {
  ({ app, cleanup } = await createTestApp({ adminPassword: ADMIN_PASSWORD }));
  admin = await createUser(app, 'admin01', ['admin'], ADMIN_PASSWORD);
  sales = await createUser(app, 'sales01', ['sales']);
  reviewer1 = await createUser(app, 'reviewer01', ['reviewer']);
  reviewer2 = await createUser(app, 'reviewer02', ['reviewer']);
  adminCookie = await loginAs(app, admin);
  salesCookie = await loginAs(app, sales);
  reviewer1Cookie = await loginAs(app, reviewer1);
  reviewer2Cookie = await loginAs(app, reviewer2);

  await api(app, 'POST', '/api/customers', adminCookie, {
    name: '客户A',
    salesOwnerId: sales.id,
  });
  const vendor = await api(app, 'POST', '/api/vendors', adminCookie, { name: '某某设计' });
  vendorId = vendor.json().vendor.id;

  orderA = await createAssignedOrder({});
  orderB = await createAssignedOrder({ routingNeedsCustomerConfirm: true });
  orderC = await createAssignedOrder({});
});

afterAll(async () => {
  await cleanup();
});

describe('审核点流程', () => {
  it('前置环节未完成时不能开始后续环节', async () => {
    const res = await start(orderA, 3);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toContain('前置环节未完成');
  });

  it('销售不能开始环节，也不能提交环节 ②', async () => {
    expect((await start(orderA, 1, salesCookie)).statusCode).toBe(403);
    expect((await start(orderB, 2)).statusCode).toBe(200);
    const res = await submit(orderB, 2, {}, salesCookie);
    expect(res.statusCode).toBe(403);
    expect(res.json().error.message).toContain('无权提交');
  });

  it('环节 ①：销售提交，指定审核人收到通知', async () => {
    expect((await start(orderA, 1)).statusCode).toBe(200);
    const res = await submit(orderA, 1, { submitNote: '客户已提供定稿原理图' }, salesCookie);
    expect(res.statusCode).toBe(200);

    const detail = (await stages(orderA))[0];
    expect(detail.stage.status).toBe('pending_review');
    expect(detail.stage.round).toBe(1);
    expect(detail.submissions[0].submittedByName).toBe('sales01');
    expect(detail.submissions[0].submitNote).toBe('客户已提供定稿原理图');

    const asReviewer = await api(app, 'GET', `/api/orders/${orderA}/stages`, reviewer1Cookie);
    expect(asReviewer.json().items[0].permissions.canReview).toBe(true);
    const asOther = await api(app, 'GET', `/api/orders/${orderA}/stages`, reviewer2Cookie);
    expect(asOther.json().items[0].permissions.canReview).toBe(false);

    const inbox = app.db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, reviewer1.id))
      .all();
    expect(inbox.some((item) => item.type === 'stage.pending_review')).toBe(true);
  });

  it('只有指定审核人能审核；退回必须选原因并提意见', async () => {
    expect((await review(orderA, 1, { decision: 'approved' }, reviewer2Cookie)).statusCode).toBe(403);
    expect((await review(orderA, 1, { decision: 'rejected' })).statusCode).toBe(400);
    expect(
      (await review(orderA, 1, { decision: 'rejected', reasonCategory: 'design_error' })).statusCode,
    ).toBe(400);

    const res = await review(orderA, 1, {
      decision: 'rejected',
      reasonCategory: 'design_error',
      comment: '封装有问题',
      findings: [{ severity: 'major', content: 'U3 封装与 datasheet 不一致' }],
    });
    expect(res.statusCode).toBe(200);

    const detail = (await stages(orderA))[0];
    expect(detail.stage.status).toBe('rework');
    expect(detail.findings).toHaveLength(1);
    expect(detail.findings[0].status).toBe('open');
    expect(detail.reviews[0].decision).toBe('rejected');
    expect(detail.reviews[0].reasonCategory).toBe('design_error');
  });

  it('有未处理的意见不能重新提交；严重意见未关闭不能通过', async () => {
    expect((await submit(orderA, 1, {}, salesCookie)).statusCode).toBe(400);

    const stageId = (await stages(orderA))[0].stage.id;
    const findingId = (await stages(orderA))[0].findings[0].id;

    // 销售不能提意见，但可以填写整改说明
    const denied = await api(app, 'POST', `/api/stages/${stageId}/findings`, salesCookie, {
      severity: 'minor',
      content: 'x',
    });
    expect(denied.statusCode).toBe(403);

    const resolved = await api(app, 'PUT', `/api/findings/${findingId}/resolve`, salesCookie, {
      resolutionNote: '已更换为 QFN-48 封装',
    });
    expect(resolved.statusCode).toBe(200);
    expect(resolved.json().finding.status).toBe('resolved');
    const again = await api(app, 'PUT', `/api/findings/${findingId}/resolve`, salesCookie, {
      resolutionNote: '再改一次',
    });
    expect(again.statusCode).toBe(400);

    const resubmitted = await submit(orderA, 1, { submitNote: '已整改' }, salesCookie);
    expect(resubmitted.statusCode).toBe(200);
    expect((await stages(orderA))[0].stage.round).toBe(2);

    const blocked = await review(orderA, 1, { decision: 'approved' });
    expect(blocked.statusCode).toBe(400);
    expect(blocked.json().error.message).toContain('未关闭');

    const closed = await api(app, 'PUT', `/api/findings/${findingId}/close`, reviewer1Cookie);
    expect(closed.statusCode).toBe(200);
    expect(closed.json().finding.status).toBe('closed');
    expect((await api(app, 'PUT', `/api/findings/${findingId}/close`, reviewer1Cookie)).statusCode).toBe(
      400,
    );

    const approved = await review(orderA, 1, { decision: 'approved', comment: '可以' });
    expect(approved.statusCode).toBe(200);
    expect(approved.json().stages[0].status).toBe('pending_confirm');
  });

  it('客户确认必须填写客户姓名；邮件确认要有凭证；确认后环节完成，订单进入下一环节', async () => {
    const missingName = await confirm(orderA, 1, { decision: 'confirmed', channel: 'email' });
    expect(missingName.statusCode).toBe(400);

    const noEvidence = await confirm(orderA, 1, {
      decision: 'confirmed',
      customerName: '张工',
      channel: 'email',
    });
    expect(noEvidence.statusCode).toBe(400);
    expect(noEvidence.json().error.message).toContain('凭证');

    const evidence = await uploadFile(orderA, 1, adminCookie, 'evidence', '邮件截图.png');
    const res = await confirm(orderA, 1, {
      decision: 'confirmed',
      customerName: '张工',
      channel: 'email',
      comment: '邮件确认',
      evidenceFileId: evidence.id,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().stages[0].status).toBe('completed');
    expect(res.json().order.currentStageSeq).toBe(2);
    expect(res.json().order.status).toBe('in_progress');

    const detail = (await stages(orderA))[0];
    const lastReview = detail.reviews[detail.reviews.length - 1];
    expect(lastReview.reviewType).toBe('customer');
    expect(lastReview.reviewerName).toBe('张工');
    expect(lastReview.channel).toBe('email');
    expect(lastReview.evidenceFileId).toBe(evidence.id);
  });

  it('环节 ②：没有缺项时审核通过即完成', async () => {
    expect((await start(orderA, 2)).statusCode).toBe(200);
    expect((await submit(orderA, 2)).statusCode).toBe(200);
    const res = await review(orderA, 2, { decision: 'approved' });
    expect(res.statusCode).toBe(200);
    expect(res.json().stages[1].status).toBe('completed');
    expect(res.json().order.currentStageSeq).toBe(3);
  });

  it('环节 ③：跳过必须填原因', async () => {
    expect((await skip(orderA, 3, {})).statusCode).toBe(400);
    const res = await skip(orderA, 3, { reason: '客户只做布线修改，布局沿用旧版' });
    expect(res.statusCode).toBe(200);
    expect(res.json().stages[2].status).toBe('skipped');
    expect(res.json().order.currentStageSeq).toBe(4);
  });

  it('环节 ④：订单未勾选客户确认时，审核通过即完成', async () => {
    expect((await start(orderA, 4)).statusCode).toBe(200);
    expect((await submit(orderA, 4)).statusCode).toBe(200);
    const res = await review(orderA, 4, { decision: 'approved' });
    expect(res.json().stages[3].status).toBe('completed');
    expect(res.json().order.currentStageSeq).toBe(5);
  });

  it('环节 ⑤：不能跳过；通过后订单待验收，客户确认后订单完成', async () => {
    expect((await skip(orderA, 5, { reason: '不审了' })).statusCode).toBe(400);
    expect((await start(orderA, 5)).statusCode).toBe(200);
    expect((await submit(orderA, 5)).statusCode).toBe(200);

    const approved = await review(orderA, 5, { decision: 'approved' });
    expect(approved.json().stages[4].status).toBe('pending_confirm');
    expect(approved.json().order.status).toBe('pending_accept');

    const confirmed = await confirm(orderA, 5, {
      decision: 'confirmed',
      customerName: '张工',
      channel: 'meeting',
    });
    expect(confirmed.json().order.status).toBe('completed');
    expect(confirmed.json().order.currentStageSeq).toBeNull();

    // 订单已结束，不能再推进
    expect((await start(orderA, 1)).statusCode).toBe(400);
  });

  it('时间轴记录环节流转', async () => {
    const res = await api(app, 'GET', `/api/orders/${orderA}/timeline`, adminCookie);
    const items = res.json().items as { action: string; stageSeq: number | null }[];
    const actions = items.map((item) => item.action);
    expect(actions).toContain('resubmit');
    expect(actions).toContain('reject');
    expect(actions).toContain('approve');
    expect(items.some((item) => item.stageSeq === 5 && item.action === 'confirm')).toBe(true);
    expect(items.some((item) => item.stageSeq === 3 && item.action === 'skip')).toBe(true);
  });

  it('环节 ②：有缺项时送客户确认；客户退回后重新提交，无缺项直接完成', async () => {
    // ② 在前面的用例里已由管理员开始
    expect((await submit(orderB, 2, { hasOpenIssues: true, issueNote: '缺 3D 模型和板框 DXF' })).statusCode).toBe(200);

    const pending = await review(orderB, 2, { decision: 'approved' });
    expect(pending.json().stages[1].status).toBe('pending_confirm');
    expect(pending.json().stages[1].hasOpenIssues).toBe(true);

    const noComment = await confirm(orderB, 2, {
      decision: 'rejected',
      customerName: '张工',
      channel: 'wechat',
    });
    expect(noComment.statusCode).toBe(400);

    const evidence = await uploadFile(orderB, 2, adminCookie, 'evidence', '微信截图.png');
    const rejected = await confirm(orderB, 2, {
      decision: 'rejected',
      customerName: '张工',
      channel: 'wechat',
      comment: '板框尺寸已更新',
      evidenceFileId: evidence.id,
    });
    expect(rejected.json().stages[1].status).toBe('rework');

    expect((await submit(orderB, 2, { hasOpenIssues: false })).statusCode).toBe(200);
    const done = await review(orderB, 2, { decision: 'approved' });
    expect(done.json().stages[1].status).toBe('completed');
  });

  it('环节 ④：订单勾选了需客户确认时，审核通过后进入待客户确认', async () => {
    for (const seq of [1, 3]) {
      expect((await start(orderB, seq)).statusCode).toBe(200);
      expect((await submit(orderB, seq)).statusCode).toBe(200);
      const reviewed = await review(orderB, seq, { decision: 'approved' });
      expect(reviewed.json().stages[seq - 1].status).toBe('pending_confirm');
      const confirmed = await confirm(orderB, seq, {
        decision: 'confirmed',
        customerName: '张工',
        channel: 'phone',
      });
      expect(confirmed.json().stages[seq - 1].status).toBe('completed');
    }

    expect((await start(orderB, 4)).statusCode).toBe(200);
    expect((await submit(orderB, 4)).statusCode).toBe(200);
    const res = await review(orderB, 4, { decision: 'approved' });
    expect(res.json().stages[3].status).toBe('pending_confirm');

    const confirmed = await confirm(orderB, 4, {
      decision: 'confirmed',
      customerName: '张工',
      channel: 'phone',
    });
    expect(confirmed.json().stages[3].status).toBe('completed');
  });

  it('挂起的订单不能推进环节', async () => {
    const suspended = await api(app, 'POST', `/api/orders/${orderC}/suspend`, adminCookie, {
      reason: '等客户',
    });
    expect(suspended.statusCode).toBe(200);

    const res = await start(orderC, 1);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toContain('可推进');
  });
});
