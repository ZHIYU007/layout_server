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
let designer: TestUser;
let adminCookie: string;
let salesCookie: string;
let reviewer1Cookie: string;
let reviewer2Cookie: string;
let designerCookie: string;
let orderA: number;
let orderB: number;
let orderC: number;
let orderD: number;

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
    designerId: designer.id,
    pmOwnerId: admin.id,
    reviewerId: reviewer1.id,
    routingNeedsCustomerConfirm: extra.routingNeedsCustomerConfirm === true,
  });
  if (assigned.statusCode !== 200) throw new Error(assigned.body);
  return id;
}

async function stages(orderId: number, cookie = adminCookie) {
  const res = await api(app, 'GET', `/api/orders/${orderId}/stages`, cookie);
  if (res.statusCode !== 200) throw new Error(`读取环节失败：${res.statusCode} ${res.body}`);
  return res.json().items;
}

/** 按序号取环节，不依赖数组下标 */
async function stage(orderId: number, seq: number, cookie = adminCookie) {
  const item = (await stages(orderId, cookie)).find(
    (s: { stage: { seq: number } }) => s.stage.seq === seq,
  );
  if (!item) throw new Error(`找不到环节 ${seq}`);
  return item;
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
  designer = await createUser(app, 'designer01', ['designer']);
  adminCookie = await loginAs(app, admin);
  salesCookie = await loginAs(app, sales);
  reviewer1Cookie = await loginAs(app, reviewer1);
  reviewer2Cookie = await loginAs(app, reviewer2);
  designerCookie = await loginAs(app, designer);

  await api(app, 'POST', '/api/customers', adminCookie, {
    name: '客户A',
    salesOwnerId: sales.id,
  });

  orderA = await createAssignedOrder({});
  orderB = await createAssignedOrder({ routingNeedsCustomerConfirm: true });
  orderC = await createAssignedOrder({});
  orderD = await createAssignedOrder({});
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
    expect((await start(orderA, 2, salesCookie)).statusCode).toBe(403);
    expect((await start(orderB, 2)).statusCode).toBe(200);
    const res = await submit(orderB, 2, {}, salesCookie);
    expect(res.statusCode).toBe(403);
    expect(res.json().error.message).toContain('无权提交');
  });

  it('环节 ②：管理员提交，指定审核人收到通知', async () => {
    expect((await start(orderA, 2)).statusCode).toBe(200);
    const res = await submit(orderA, 2, { submitNote: '输入资料已核对' });
    expect(res.statusCode).toBe(200);

    const detail = (await stages(orderA))[0];
    expect(detail.stage.status).toBe('pending_review');
    expect(detail.stage.round).toBe(1);
    expect(detail.submissions[0].submittedByName).toBe('admin01');
    expect(detail.submissions[0].submitNote).toBe('输入资料已核对');

    const asReviewer = await api(app, 'GET', `/api/orders/${orderA}/stages`, reviewer1Cookie);
    expect(asReviewer.json().items[0].permissions.canReview).toBe(true);
    // 没被指派到这个订单的审核人看不到
    const asOther = await api(app, 'GET', `/api/orders/${orderA}/stages`, reviewer2Cookie);
    expect(asOther.statusCode).toBe(403);

    const inbox = app.db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, reviewer1.id))
      .all();
    expect(inbox.some((item) => item.type === 'stage.pending_review')).toBe(true);
  });

  it('只有指定审核人能审核；退回必须选原因、提意见并给设计师说明', async () => {
    expect((await review(orderA, 2,{ decision: 'approved' }, reviewer2Cookie)).statusCode).toBe(403);
    expect((await review(orderA, 2,{ decision: 'rejected' })).statusCode).toBe(400);
    expect(
      (await review(orderA, 2,{ decision: 'rejected', reasonCategory: 'design_error' })).statusCode,
    ).toBe(400);

    const noNote = await review(orderA, 2,{
      decision: 'rejected',
      reasonCategory: 'design_error',
      findings: [{ severity: 'major', content: 'U3 封装与 datasheet 不一致' }],
    });
    expect(noNote.statusCode).toBe(400);
    expect(noNote.json().error.message).toContain('设计师');

    const res = await review(orderA, 2,{
      decision: 'rejected',
      reasonCategory: 'design_error',
      comment: '封装有问题',
      designerNote: '请核对 U3 封装',
      findings: [{ severity: 'major', content: 'U3 封装与 datasheet 不一致' }],
    });
    expect(res.statusCode).toBe(200);

    const detail = (await stages(orderA))[0];
    expect(detail.stage.status).toBe('rework');
    expect(detail.findings).toHaveLength(1);
    expect(detail.findings[0].status).toBe('open');
    // 退回给设计师的意见默认对他可见
    expect(detail.findings[0].visibility).toBe('designer');
    expect(detail.reviews[0].decision).toBe('rejected');
    expect(detail.reviews[0].reasonCategory).toBe('design_error');
    expect(detail.reviews[0].designerNote).toBe('请核对 U3 封装');
  });

  it('有未处理的意见不能重新提交；意见未关闭不能通过', async () => {
    expect((await submit(orderA, 2)).statusCode).toBe(400);

    const stageId = (await stages(orderA))[0].stage.id;
    const findingId = (await stages(orderA))[0].findings[0].id;

    // 销售不能提意见，也不能填写别人负责的环节的整改说明
    const denied = await api(app, 'POST', `/api/stages/${stageId}/findings`, salesCookie, {
      severity: 'minor',
      content: 'x',
    });
    expect(denied.statusCode).toBe(403);
    const resolveDenied = await api(app, 'PUT', `/api/findings/${findingId}/resolve`, salesCookie, {
      resolutionNote: 'x',
    });
    expect(resolveDenied.statusCode).toBe(403);

    const resolved = await api(app, 'PUT', `/api/findings/${findingId}/resolve`, adminCookie, {
      resolutionNote: '已更换为 QFN-48 封装',
    });
    expect(resolved.statusCode).toBe(200);
    expect(resolved.json().finding.status).toBe('resolved');
    const again = await api(app, 'PUT', `/api/findings/${findingId}/resolve`, adminCookie, {
      resolutionNote: '再改一次',
    });
    expect(again.statusCode).toBe(400);

    const resubmitted = await submit(orderA, 2, {
      submitNote: '已整改',
      hasOpenIssues: true,
      issueNote: '缺 3D 模型',
    });
    expect(resubmitted.statusCode).toBe(200);
    expect((await stages(orderA))[0].stage.round).toBe(2);

    const blocked = await review(orderA, 2, { decision: 'approved' });
    expect(blocked.statusCode).toBe(400);
    expect(blocked.json().error.message).toContain('未关闭');

    const closed = await api(app, 'PUT', `/api/findings/${findingId}/close`, reviewer1Cookie);
    expect(closed.statusCode).toBe(200);
    expect(closed.json().finding.status).toBe('closed');
    expect((await api(app, 'PUT', `/api/findings/${findingId}/close`, reviewer1Cookie)).statusCode).toBe(
      400,
    );

    const approved = await review(orderA, 2,{ decision: 'approved', comment: '可以' });
    expect(approved.statusCode).toBe(200);
    expect(approved.json().stages[0].status).toBe('pending_confirm');

    // 审核通过后环节不再处于当前状态，不能再提意见
    const late = await api(app, 'POST', `/api/stages/${stageId}/findings`, reviewer1Cookie, {
      severity: 'minor',
      content: 'x',
    });
    expect(late.statusCode).toBe(403);
  });

  it('客户确认必须填写客户姓名；邮件确认要有凭证；确认后环节完成，订单进入下一环节', async () => {
    const missingName = await confirm(orderA, 2, { decision: 'confirmed', channel: 'email' });
    expect(missingName.statusCode).toBe(400);

    const noEvidence = await confirm(orderA, 2, {
      decision: 'confirmed',
      customerName: '张工',
      channel: 'email',
    });
    expect(noEvidence.statusCode).toBe(400);
    expect(noEvidence.json().error.message).toContain('凭证');

    const evidence = await uploadFile(orderA, 2, adminCookie, 'evidence', '邮件截图.png');
    const res = await confirm(orderA, 2, {
      decision: 'confirmed',
      customerName: '张工',
      channel: 'email',
      comment: '邮件确认',
      evidenceFileId: evidence.id,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().stages[0].status).toBe('completed');
    expect(res.json().order.currentStageSeq).toBe(3);
    expect(res.json().order.status).toBe('in_progress');

    const detail = (await stages(orderA))[0];
    const lastReview = detail.reviews[detail.reviews.length - 1];
    expect(lastReview.reviewType).toBe('customer');
    expect(lastReview.reviewerName).toBe('张工');
    expect(lastReview.channel).toBe('email');
    expect(lastReview.evidenceFileId).toBe(evidence.id);
  });

  it('环节 ③：跳过必须填原因', async () => {
    expect((await skip(orderA, 3, {})).statusCode).toBe(400);
    const res = await skip(orderA, 3, { reason: '客户只做布线修改，布局沿用旧版' });
    expect(res.statusCode).toBe(200);
    expect((await stage(orderA, 3)).stage.status).toBe('skipped');
    expect(res.json().order.currentStageSeq).toBe(4);
  });

  it('环节 ④：订单未勾选客户确认时，审核通过即完成', async () => {
    expect((await start(orderA, 4)).statusCode).toBe(200);
    expect((await submit(orderA, 4)).statusCode).toBe(200);
    const res = await review(orderA, 4, { decision: 'approved' });
    expect((await stage(orderA, 4)).stage.status).toBe('completed');
    expect(res.json().order.currentStageSeq).toBe(5);
  });

  it('环节 ⑤：不能跳过；通过后订单待验收，客户确认后订单完成', async () => {
    expect((await skip(orderA, 5, { reason: '不审了' })).statusCode).toBe(400);
    expect((await start(orderA, 5)).statusCode).toBe(200);
    expect((await submit(orderA, 5)).statusCode).toBe(200);

    const approved = await review(orderA, 5, { decision: 'approved' });
    expect((await stage(orderA, 5)).stage.status).toBe('pending_confirm');
    expect(approved.json().order.status).toBe('pending_accept');

    const confirmed = await confirm(orderA, 5, {
      decision: 'confirmed',
      customerName: '张工',
      channel: 'meeting',
    });
    expect(confirmed.json().order.status).toBe('completed');
    expect(confirmed.json().order.currentStageSeq).toBeNull();

    // 订单已结束，不能再推进
    expect((await start(orderA, 2)).statusCode).toBe(400);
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
    expect(pending.json().stages[0].status).toBe('pending_confirm');
    expect(pending.json().stages[0].hasOpenIssues).toBe(true);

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
    expect(rejected.json().stages[0].status).toBe('rework');

    expect((await submit(orderB, 2, { hasOpenIssues: false })).statusCode).toBe(200);
    const done = await review(orderB, 2, { decision: 'approved' });
    expect(done.json().stages[0].status).toBe('completed');
  });

  it('环节 ④：订单勾选了需客户确认时，审核通过后进入待客户确认', async () => {
    // ③ 必须客户确认
    expect((await start(orderB, 3)).statusCode).toBe(200);
    expect((await submit(orderB, 3)).statusCode).toBe(200);
    const reviewed = await review(orderB, 3, { decision: 'approved' });
    expect(reviewed.statusCode).toBe(200);
    expect((await stage(orderB, 3)).stage.status).toBe('pending_confirm');
    const confirmed3 = await confirm(orderB, 3, {
      decision: 'confirmed',
      customerName: '张工',
      channel: 'phone',
    });
    expect(confirmed3.statusCode).toBe(200);
    expect((await stage(orderB, 3)).stage.status).toBe('completed');

    expect((await start(orderB, 4)).statusCode).toBe(200);
    expect((await submit(orderB, 4)).statusCode).toBe(200);
    const res = await review(orderB, 4, { decision: 'approved' });
    expect(res.statusCode).toBe(200);
    expect((await stage(orderB, 4)).stage.status).toBe('pending_confirm');

    const confirmed = await confirm(orderB, 4, {
      decision: 'confirmed',
      customerName: '张工',
      channel: 'phone',
    });
    expect(confirmed.statusCode).toBe(200);
    expect((await stage(orderB, 4)).stage.status).toBe('completed');
  });

  it('挂起的订单不能推进环节', async () => {
    const suspended = await api(app, 'POST', `/api/orders/${orderC}/suspend`, adminCookie, {
      reason: '等客户',
    });
    expect(suspended.statusCode).toBe(200);

    const res = await start(orderC, 2);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toContain('可推进');
  });
});

describe('设计师与审核人的范围', () => {
  it('设计师看不到客户信息，能看到完整的上游', async () => {
    const detail = await api(app, 'GET', `/api/orders/${orderD}`, designerCookie);
    expect(detail.statusCode).toBe(200);
    expect(detail.json().customer).toBeNull();
    expect(detail.json().contact).toBeNull();
    expect(detail.json().salesOwner).toBeNull();
    expect(detail.json().stages).toHaveLength(4);
    expect((await api(app, 'GET', '/api/customers', designerCookie)).statusCode).toBe(403);
  });

  it('设计师不能开始或提交 ②，也不能在评审过程完成前开始 ⑤', async () => {
    expect((await start(orderD, 2, designerCookie)).statusCode).toBe(403);
    const fifth = await start(orderD, 5, designerCookie);
    expect(fifth.statusCode).toBe(400);
    expect(fifth.json().error.message).toContain('前置环节未完成');
  });

  it('上游完成后，设计师开始并提交环节 ③', async () => {
    // ②：管理员提交，审核通过
    expect((await start(orderD, 2)).statusCode).toBe(200);
    expect((await submit(orderD, 2)).statusCode).toBe(200);
    expect((await review(orderD, 2, { decision: 'approved' })).statusCode).toBe(200);

    // 设计师只能往自己负责的环节上传交付物和整改截图
    const asEvidence = await upload(
      app,
      `/api/orders/${orderD}/files`,
      designerCookie,
      { category: 'evidence', stageSeq: '3' },
      [{ name: '凭证.png', content: 'x' }],
    );
    expect(asEvidence.statusCode).toBe(403);
    const orderLevel = await upload(
      app,
      `/api/orders/${orderD}/files`,
      designerCookie,
      { category: 'deliverable' },
      [{ name: 'a.txt', content: 'x' }],
    );
    expect(orderLevel.statusCode).toBe(403);
    const upstream = await upload(
      app,
      `/api/orders/${orderD}/files`,
      designerCookie,
      { category: 'deliverable', stageSeq: '2' },
      [{ name: 'b.txt', content: 'x' }],
    );
    expect(upstream.statusCode).toBe(403);

    expect((await start(orderD, 3, designerCookie)).statusCode).toBe(200);
    const res = await submit(orderD, 3, { submitNote: '布局完成' }, designerCookie);
    expect(res.statusCode).toBe(200);
    expect((await stage(orderD, 3)).stage.status).toBe('pending_review');
  });

  it('审核人退回时必须给设计师说明；设计师只看到对他可见的意见和说明', async () => {
    const noNote = await review(orderD, 3, {
      decision: 'rejected',
      reasonCategory: 'design_error',
      findings: [{ severity: 'major', content: '电源模块离接口太远' }],
    });
    expect(noNote.statusCode).toBe(400);
    expect(noNote.json().error.message).toContain('设计师');

    // 一条对设计师可见（默认），一条仅内部，各带一张截图
    const visibleShot = await uploadFile(orderD, 3, reviewer1Cookie, 'attachment', '问题截图.png');
    const internalShot = await uploadFile(orderD, 3, reviewer1Cookie, 'attachment', '内部截图.png');
    const res = await review(orderD, 3, {
      decision: 'rejected',
      reasonCategory: 'design_error',
      comment: '内部备注：客户下周才给结构图',
      designerNote: '电源模块请移到板边',
      findings: [
        { severity: 'major', content: '电源模块离接口太远', attachmentFileIds: [visibleShot.id] },
        {
          severity: 'minor',
          content: '内部：丝印待定',
          visibility: 'internal',
          attachmentFileIds: [internalShot.id],
        },
      ],
    });
    expect(res.statusCode).toBe(200);

    const asDesigner = await stage(orderD, 3, designerCookie);
    expect(asDesigner.stage.status).toBe('rework');
    expect(asDesigner.findings).toHaveLength(1);
    expect(asDesigner.findings[0].content).toBe('电源模块离接口太远');
    expect(asDesigner.findings[0].visibility).toBe('designer');
    expect(asDesigner.reviews).toHaveLength(1);
    expect(asDesigner.reviews[0].decision).toBe('rejected');
    expect(asDesigner.reviews[0].designerNote).toBe('电源模块请移到板边');
    // 内部审核说明不外发
    expect(asDesigner.reviews[0].comment).toBeNull();
    const visibleIds = asDesigner.files.map((file: { id: number }) => file.id);
    expect(visibleIds).toContain(visibleShot.id);
    expect(visibleIds).not.toContain(internalShot.id);

    // 审核人看得到全部
    const asReviewer = await stage(orderD, 3, reviewer1Cookie);
    expect(asReviewer.findings).toHaveLength(2);
    expect(asReviewer.reviews[0].comment).toBe('内部备注：客户下周才给结构图');
  });

  it('设计师只能处理对他可见的意见；内部意见不阻塞他重新提交', async () => {
    const visibleFinding = (await stage(orderD, 3, designerCookie)).findings[0];
    const internalFinding = (await stage(orderD, 3, reviewer1Cookie)).findings.find(
      (finding: { visibility: string }) => finding.visibility === 'internal',
    );

    const denied = await api(app, 'PUT', `/api/findings/${internalFinding.id}/resolve`, designerCookie, {
      resolutionNote: 'x',
    });
    expect(denied.statusCode).toBe(403);

    // 可见意见没处理时不能重新提交
    expect((await submit(orderD, 3, {}, designerCookie)).statusCode).toBe(400);

    const resolved = await api(app, 'PUT', `/api/findings/${visibleFinding.id}/resolve`, designerCookie, {
      resolutionNote: '已移到板边',
    });
    expect(resolved.statusCode).toBe(200);

    // 内部意见还开着，设计师也可以重新提交
    const resubmitted = await submit(orderD, 3, {}, designerCookie);
    expect(resubmitted.statusCode).toBe(200);
    expect((await stage(orderD, 3)).stage.round).toBe(2);
  });

  it('审核人只能在当前环节提意见和关闭意见；通过前所有意见都要关闭', async () => {
    const all = (await stage(orderD, 3)).findings as { id: number }[];

    const blocked = await review(orderD, 3, { decision: 'approved' });
    expect(blocked.statusCode).toBe(400);
    expect(blocked.json().error.message).toContain('未关闭');

    // 上下游只读：已完成的 ② 和还没开始的 ④ 都不能提意见
    const upstream = await api(app, 'POST', `/api/stages/${(await stage(orderD, 2)).stage.id}/findings`, reviewer1Cookie, {
      severity: 'minor',
      content: 'x',
    });
    expect(upstream.statusCode).toBe(403);
    const downstream = await api(app, 'POST', `/api/stages/${(await stage(orderD, 4)).stage.id}/findings`, reviewer1Cookie, {
      severity: 'minor',
      content: 'x',
    });
    expect(downstream.statusCode).toBe(403);

    for (const finding of all) {
      expect((await api(app, 'PUT', `/api/findings/${finding.id}/close`, reviewer1Cookie)).statusCode).toBe(200);
    }
    const approved = await review(orderD, 3, { decision: 'approved' });
    expect(approved.statusCode).toBe(200);
    expect((await stage(orderD, 3)).stage.status).toBe('pending_confirm');
  });

  it('设计师看不到客户确认的结论和凭证；审核人看不到确认人、说明和凭证', async () => {
    const evidence = await uploadFile(orderD, 3, adminCookie, 'evidence', '邮件截图.png');
    const confirmed = await confirm(orderD, 3, {
      decision: 'confirmed',
      customerName: '张工',
      channel: 'email',
      comment: '邮件确认',
      evidenceFileId: evidence.id,
    });
    expect(confirmed.statusCode).toBe(200);

    const asDesigner = await stage(orderD, 3, designerCookie);
    expect(asDesigner.stage.status).toBe('completed');
    expect(asDesigner.reviews.every((r: { reviewType: string }) => r.reviewType === 'internal')).toBe(true);
    expect(asDesigner.files.some((f: { category: string }) => f.category === 'evidence')).toBe(false);
    expect((await api(app, 'GET', `/api/files/${evidence.id}/download`, designerCookie)).statusCode).toBe(404);

    const asReviewer = await stage(orderD, 3, reviewer1Cookie);
    const customerReview = asReviewer.reviews.find((r: { reviewType: string }) => r.reviewType === 'customer');
    expect(customerReview.decision).toBe('approved');
    expect(customerReview.reviewerName).toBeNull();
    expect(customerReview.comment).toBeNull();
    expect(customerReview.evidenceFileId).toBeNull();
    expect(asReviewer.files.some((f: { category: string }) => f.category === 'evidence')).toBe(false);
  });

  it('整个设计评审过程完成后，设计师才能提交最终交付', async () => {
    const early = await start(orderD, 5, designerCookie);
    expect(early.statusCode).toBe(400);
    expect(early.json().error.message).toContain('前置环节未完成');

    expect((await start(orderD, 4, designerCookie)).statusCode).toBe(200);
    expect((await submit(orderD, 4, {}, designerCookie)).statusCode).toBe(200);
    expect((await review(orderD, 4, { decision: 'approved' })).statusCode).toBe(200);

    expect((await start(orderD, 5, designerCookie)).statusCode).toBe(200);
    const res = await submit(orderD, 5, {}, designerCookie);
    expect(res.statusCode).toBe(200);
    expect((await stage(orderD, 5)).stage.status).toBe('pending_review');
  });

  it('没被指派的审核人看不到这张订单', async () => {
    const cookie = await loginAs(app, reviewer2);
    expect((await api(app, 'GET', `/api/orders/${orderD}`, cookie)).statusCode).toBe(403);
  });
});
