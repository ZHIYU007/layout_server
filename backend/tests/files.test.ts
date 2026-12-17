import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLogs, files, sysConfigs } from '../src/db/schema/index.js';
import {
  api,
  createTestApp,
  createUser,
  HEADERS,
  loginAs,
  upload,
  type TestUser,
  type UploadFilePart,
} from './helpers.js';

const ADMIN_PASSWORD = 'Test@123456';

let app: FastifyInstance;
let cleanup: () => Promise<void>;
let admin: TestUser;
let sales1: TestUser;
let sales2: TestUser;
let reviewer: TestUser;
let designer: TestUser;
let adminCookie: string;
let salesCookie: string;
let otherSalesCookie: string;
let reviewerCookie: string;

async function createOrder(): Promise<number> {
  const created = await api(app, 'POST', '/api/orders', adminCookie, {
    customerId: 1,
    projectName: '项目',
    boardName: '板卡',
  });
  if (created.statusCode !== 201) throw new Error(created.body);
  const id = created.json().order.id;
  await api(app, 'POST', `/api/orders/${id}/submit`, adminCookie);
  const assigned = await api(app, 'POST', `/api/orders/${id}/assign`, adminCookie, {
    designerId: designer.id,
    pmOwnerId: admin.id,
    reviewerId: reviewer.id,
  });
  if (assigned.statusCode !== 200) throw new Error(assigned.body);
  return id;
}

const up = (
  orderId: number,
  cookie: string,
  fields: Record<string, string>,
  parts: UploadFilePart[],
) => upload(app, `/api/orders/${orderId}/files`, cookie, fields, parts);

async function stageDetail(orderId: number, seq: number) {
  const res = await api(app, 'GET', `/api/orders/${orderId}/stages`, adminCookie);
  return res.json().items.find((item: { stage: { seq: number } }) => item.stage.seq === seq);
}

const start = (orderId: number, seq: number) =>
  api(app, 'POST', `/api/orders/${orderId}/stages/${seq}/start`, adminCookie, {});
const submit = (orderId: number, seq: number, cookie = adminCookie) =>
  api(app, 'POST', `/api/orders/${orderId}/stages/${seq}/submit`, cookie, {});
const review = (orderId: number, seq: number, body: unknown) =>
  api(app, 'POST', `/api/orders/${orderId}/stages/${seq}/review`, reviewerCookie, body);
const confirm = (orderId: number, seq: number, body: unknown) =>
  api(app, 'POST', `/api/orders/${orderId}/stages/${seq}/confirm`, adminCookie, body);

/** 开始环节并提交一份交付物，环节进入待审核 */
async function startAndSubmit(orderId: number, seq: number) {
  await start(orderId, seq);
  const uploaded = await up(
    orderId,
    adminCookie,
    { category: 'deliverable', stageSeq: String(seq) },
    [{ name: `环节${seq}交付物.txt`, content: `内容-${orderId}-${seq}` }],
  );
  if (uploaded.statusCode !== 201) throw new Error(uploaded.body);
  const submitted = await submit(orderId, seq);
  if (submitted.statusCode !== 200) throw new Error(submitted.body);
}

beforeAll(async () => {
  ({ app, cleanup } = await createTestApp({ adminPassword: ADMIN_PASSWORD }));
  admin = await createUser(app, 'admin01', ['admin'], ADMIN_PASSWORD);
  sales1 = await createUser(app, 'sales01', ['sales']);
  sales2 = await createUser(app, 'sales02', ['sales']);
  reviewer = await createUser(app, 'reviewer01', ['reviewer']);
  designer = await createUser(app, 'designer01', ['designer']);
  adminCookie = await loginAs(app, admin);
  salesCookie = await loginAs(app, sales1);
  otherSalesCookie = await loginAs(app, sales2);
  reviewerCookie = await loginAs(app, reviewer);

  await api(app, 'POST', '/api/customers', adminCookie, {
    name: '客户A',
    salesOwnerId: sales1.id,
  });
  await api(app, 'POST', '/api/customers', adminCookie, {
    name: '客户B',
    salesOwnerId: sales2.id,
  });
});

afterAll(async () => {
  await cleanup();
});

describe('文件上传与管理', () => {
  it('上传订单资料：中文文件名保留，出现在订单文件列表里', async () => {
    const orderId = await createOrder();
    const res = await up(
      orderId,
      salesCookie,
      { category: 'input' },
      [{ name: '原理图_V1.pdf', content: 'schematic' }],
    );
    expect(res.statusCode).toBe(201);

    const file = res.json().files[0];
    expect(file.originalName).toBe('原理图_V1.pdf');
    expect(file.fileExt).toBe('pdf');
    expect(file.version).toBe(1);
    expect(file.isLatest).toBe(true);
    expect(file.uploadedByName).toBe('sales01');
    expect(file.stageSeq).toBeNull();
    expect(file.submissionId).toBeNull();

    const list = await api(app, 'GET', `/api/orders/${orderId}/files`, adminCookie);
    expect(list.statusCode).toBe(200);
    expect(list.json().items).toHaveLength(1);
  });

  it('一次上传多个文件；上传到环节的文件出现在环节里', async () => {
    const orderId = await createOrder();
    const res = await up(
      orderId,
      salesCookie,
      { category: 'deliverable', stageSeq: '2' },
      [
        { name: '网表.net', content: 'netlist' },
        { name: '板框.dxf', content: 'outline' },
      ],
    );
    expect(res.statusCode).toBe(201);
    expect(res.json().files).toHaveLength(2);

    const detail = await stageDetail(orderId, 2);
    expect(detail.files).toHaveLength(2);
    expect(detail.files.map((file: { stageSeq: number }) => file.stageSeq)).toEqual([2, 2]);
    expect(detail.files[0].stageName).toBe('Layout 前数据确认');
  });

  it('同名文件再次上传成为新版本，旧版本不再是最新', async () => {
    const orderId = await createOrder();
    const first = await up(
      orderId,
      salesCookie,
      { category: 'input' },
      [{ name: '原理图.pdf', content: 'v1' }],
    );
    const second = await up(
      orderId,
      salesCookie,
      { category: 'input' },
      [{ name: '原理图.pdf', content: 'v2' }],
    );
    expect(second.statusCode).toBe(201);
    expect(second.json().files[0].version).toBe(2);

    const list = await api(app, 'GET', `/api/orders/${orderId}/files`, adminCookie);
    const items = list.json().items as { id: number; version: number; isLatest: boolean }[];
    expect(items.map((item) => item.version)).toEqual([1, 2]);
    expect(items.map((item) => item.isLatest)).toEqual([false, true]);
    expect(items[0].id).toBe(first.json().files[0].id);
  });

  it('内容相同的文件不能重复上传', async () => {
    const orderId = await createOrder();
    await up(orderId, salesCookie, { category: 'input' }, [{ name: 'a.txt', content: 'same' }]);
    const dup = await up(
      orderId,
      salesCookie,
      { category: 'other' },
      [{ name: 'b.txt', content: 'same' }],
    );
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.message).toContain('内容相同');
  });

  it('空文件、可执行文件、未知类别、不存在的环节都被拒绝', async () => {
    const orderId = await createOrder();
    const empty = await up(orderId, salesCookie, { category: 'input' }, [
      { name: 'c.txt', content: '' },
    ]);
    expect(empty.statusCode).toBe(400);

    const exe = await up(
      orderId,
      salesCookie,
      { category: 'input' },
      [{ name: 'tool.exe', content: 'MZ' }],
    );
    expect(exe.statusCode).toBe(400);
    expect(exe.json().error.message).toContain('.exe');

    const badCategory = await up(
      orderId,
      salesCookie,
      { category: 'unknown' },
      [{ name: 'd.txt', content: 'd' }],
    );
    expect(badCategory.statusCode).toBe(400);

    const badStage = await up(
      orderId,
      salesCookie,
      { category: 'deliverable', stageSeq: '9' },
      [{ name: 'e.txt', content: 'e' }],
    );
    expect(badStage.statusCode).toBe(404);

    const none = await up(orderId, salesCookie, { category: 'input' }, []);
    expect(none.statusCode).toBe(400);

    // 没有任何文件被留下
    const list = await api(app, 'GET', `/api/orders/${orderId}/files`, adminCookie);
    expect(list.json().items).toHaveLength(0);
  });

  it('一批文件里有一个不合格，整批都不保留', async () => {
    const orderId = await createOrder();
    const res = await up(
      orderId,
      salesCookie,
      { category: 'input' },
      [
        { name: 'ok.txt', content: 'ok' },
        { name: 'setup.bat', content: 'echo' },
      ],
    );
    expect(res.statusCode).toBe(400);

    const list = await api(app, 'GET', `/api/orders/${orderId}/files`, adminCookie);
    expect(list.json().items).toHaveLength(0);
    const rows = app.db.select().from(files).where(eq(files.orderId, orderId)).all();
    expect(rows).toHaveLength(0);
  });

  it('超过大小上限的文件返回 413', async () => {
    const orderId = await createOrder();
    app.db
      .update(sysConfigs)
      .set({ value: '0' })
      .where(eq(sysConfigs.key, 'max_upload_mb'))
      .run();
    try {
      const res = await up(
        orderId,
        salesCookie,
        { category: 'input' },
        [{ name: 'big.bin', content: 'x'.repeat(1024) }],
      );
      expect(res.statusCode).toBe(413);
    } finally {
      app.db
        .update(sysConfigs)
        .set({ value: '1024' })
        .where(eq(sysConfigs.key, 'max_upload_mb'))
        .run();
    }
  });

  it('下载带附件头并记录日志；图片可预览，其他类型不能预览', async () => {
    const orderId = await createOrder();
    const png = await up(
      orderId,
      salesCookie,
      { category: 'input' },
      [{ name: '板框图.png', content: 'PNG-DATA', type: 'image/png' }],
    );
    const txt = await up(
      orderId,
      salesCookie,
      { category: 'input' },
      [{ name: '说明.txt', content: 'hello' }],
    );
    const pngId = png.json().files[0].id as number;
    const txtId = txt.json().files[0].id as number;

    const download = await app.inject({
      method: 'GET',
      url: `/api/files/${pngId}/download`,
      headers: { cookie: adminCookie },
    });
    expect(download.statusCode).toBe(200);
    expect(download.rawPayload.toString()).toBe('PNG-DATA');
    expect(download.headers['content-disposition']).toBe(
      `attachment; filename*=UTF-8''${encodeURIComponent('板框图.png')}`,
    );
    expect(download.headers['x-content-type-options']).toBe('nosniff');
    expect(download.headers['content-type']).toContain('application/octet-stream');

    const preview = await app.inject({
      method: 'GET',
      url: `/api/files/${pngId}/preview`,
      headers: { cookie: adminCookie },
    });
    expect(preview.statusCode).toBe(200);
    expect(preview.headers['content-type']).toContain('image/png');
    expect(preview.headers['content-disposition']).toContain('inline');

    const noPreview = await app.inject({
      method: 'GET',
      url: `/api/files/${txtId}/preview`,
      headers: { cookie: adminCookie },
    });
    expect(noPreview.statusCode).toBe(400);

    const logs = app.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, 'file.download'))
      .all();
    expect(logs.some((log) => log.entityId === pngId && log.actorId === admin.id)).toBe(true);
  });

  it('只能删除自己上传且未归档的文件', async () => {
    const orderId = await createOrder();
    const own = await up(
      orderId,
      salesCookie,
      { category: 'input' },
      [{ name: 'a.txt', content: 'a' }],
    );
    const other = await up(
      orderId,
      adminCookie,
      { category: 'input' },
      [{ name: 'b.txt', content: 'b' }],
    );
    const ownId = own.json().files[0].id as number;
    const otherId = other.json().files[0].id as number;

    const denied = await api(app, 'DELETE', `/api/files/${otherId}`, salesCookie);
    expect(denied.statusCode).toBe(403);

    const deleted = await api(app, 'DELETE', `/api/files/${ownId}`, salesCookie);
    expect(deleted.statusCode).toBe(200);

    const list = await api(app, 'GET', `/api/orders/${orderId}/files`, adminCookie);
    expect(list.json().items.map((file: { id: number }) => file.id)).toEqual([otherId]);
    const gone = await app.inject({
      method: 'GET',
      url: `/api/files/${ownId}/download`,
      headers: { cookie: adminCookie },
    });
    expect(gone.statusCode).toBe(404);

    // 管理员可以删除任何人未归档的文件
    const adminDeleted = await api(app, 'DELETE', `/api/files/${otherId}`, adminCookie);
    expect(adminDeleted.statusCode).toBe(200);
  });

  it('销售不能访问别人订单的文件；未登录或缺少请求头不能上传', async () => {
    const orderId = await createOrder();
    const created = await up(
      orderId,
      salesCookie,
      { category: 'input' },
      [{ name: 'a.txt', content: 'a' }],
    );
    const fileId = created.json().files[0].id as number;

    expect((await api(app, 'GET', `/api/orders/${orderId}/files`, otherSalesCookie)).statusCode).toBe(
      403,
    );
    const download = await app.inject({
      method: 'GET',
      url: `/api/files/${fileId}/download`,
      headers: { cookie: otherSalesCookie },
    });
    expect(download.statusCode).toBe(403);
    expect(
      (await up(orderId, otherSalesCookie, { category: 'input' }, [{ name: 'x.txt', content: 'x' }]))
        .statusCode,
    ).toBe(403);

    const anonymous = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/files`,
      headers: { ...HEADERS, 'content-type': 'multipart/form-data; boundary=----x' },
      payload: '------x--\r\n',
    });
    expect(anonymous.statusCode).toBe(401);

    const noHeader = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/files`,
      headers: { cookie: salesCookie, 'content-type': 'multipart/form-data; boundary=----x' },
      payload: '------x--\r\n',
    });
    expect(noHeader.statusCode).toBe(403);
  });
});

describe('文件与审核流程', () => {
  it('没有交付物不能提交；提交后文件随提交归档且不能删除', async () => {
    const orderId = await createOrder();
    await start(orderId, 2);

    const blocked = await submit(orderId, 2);
    expect(blocked.statusCode).toBe(400);
    expect(blocked.json().error.message).toContain('交付物');

    // 输入资料不算交付物
    await up(
      orderId,
      adminCookie,
      { category: 'input', stageSeq: '2' },
      [{ name: '需求.txt', content: '需求' }],
    );
    expect((await submit(orderId, 2)).statusCode).toBe(400);

    const created = await up(
      orderId,
      adminCookie,
      { category: 'deliverable', stageSeq: '2' },
      [{ name: '输入核对表.pdf', content: 'checklist' }],
    );
    const fileId = created.json().files[0].id as number;
    const submitted = await submit(orderId, 2);
    expect(submitted.statusCode).toBe(200);

    const detail = await stageDetail(orderId, 2);
    expect(detail.files).toHaveLength(2);
    expect(
      detail.files.every(
        (file: { submissionId: number | null; round: number | null }) =>
          file.submissionId === detail.submissions[0].id && file.round === 1,
      ),
    ).toBe(true);

    const deleted = await api(app, 'DELETE', `/api/files/${fileId}`, adminCookie);
    expect(deleted.statusCode).toBe(400);
    expect(deleted.json().error.message).toContain('归档');
  });

  it('审核意见可以带截图附件；附件不能重复关联，也不能用其他类别的文件', async () => {
    const orderId = await createOrder();
    const stageId = (await stageDetail(orderId, 2)).stage.id as number;

    const shot = await up(
      orderId,
      reviewerCookie,
      { category: 'attachment' },
      [{ name: '截图.png', content: 'png', type: 'image/png' }],
    );
    const shotId = shot.json().files[0].id as number;
    const deliverable = await up(
      orderId,
      adminCookie,
      { category: 'deliverable' },
      [{ name: 'a.txt', content: 'a' }],
    );
    const deliverableId = deliverable.json().files[0].id as number;

    // 审核人只能对当前环节提意见，这里环节还没开始，用管理员验证附件的绑定规则
    const created = await api(app, 'POST', `/api/stages/${stageId}/findings`, adminCookie, {
      severity: 'major',
      content: '这里有问题',
      attachmentFileIds: [shotId],
    });
    expect(created.statusCode).toBe(201);
    const findingId = created.json().finding.id as number;

    const bound = app.db.select().from(files).where(eq(files.id, shotId)).get();
    expect(bound?.findingId).toBe(findingId);
    expect(bound?.reviewId).toBeNull();

    const again = await api(app, 'POST', `/api/stages/${stageId}/findings`, adminCookie, {
      severity: 'minor',
      content: 'x',
      attachmentFileIds: [shotId],
    });
    expect(again.statusCode).toBe(400);

    const wrongCategory = await api(app, 'POST', `/api/stages/${stageId}/findings`, adminCookie, {
      severity: 'minor',
      content: 'x',
      attachmentFileIds: [deliverableId],
    });
    expect(wrongCategory.statusCode).toBe(400);

    const missing = await api(app, 'POST', `/api/stages/${stageId}/findings`, adminCookie, {
      severity: 'minor',
      content: 'x',
      attachmentFileIds: [9999],
    });
    expect(missing.statusCode).toBe(400);
  });

  it('退回时意见里的截图与审核记录关联', async () => {
    const orderId = await createOrder();
    await startAndSubmit(orderId, 2);

    const shot = await up(
      orderId,
      reviewerCookie,
      { category: 'attachment' },
      [{ name: '封装问题.png', content: 'png', type: 'image/png' }],
    );
    const shotId = shot.json().files[0].id as number;

    const res = await review(orderId, 2,{
      decision: 'rejected',
      reasonCategory: 'design_error',
      comment: '封装有问题',
      designerNote: '请看截图',
      findings: [{ severity: 'major', content: 'U3 封装不一致', attachmentFileIds: [shotId] }],
    });
    expect(res.statusCode).toBe(200);

    const detail = await stageDetail(orderId, 2);
    expect(detail.findings).toHaveLength(1);
    const attached = detail.files.find((file: { id: number }) => file.id === shotId);
    expect(attached.findingId).toBe(detail.findings[0].id);
    expect(attached.reviewId).toBe(detail.reviews[0].id);
  });

  it('审核说明可以带截图：附件关联到审核记录，归档后不能删除', async () => {
    const orderId = await createOrder();
    await startAndSubmit(orderId, 2);

    const shot = await up(
      orderId,
      reviewerCookie,
      { category: 'attachment' },
      [{ name: '审核截图.png', content: 'png', type: 'image/png' }],
    );
    const shotId = shot.json().files[0].id as number;

    const res = await review(orderId, 2,{
      decision: 'approved',
      comment: '封装齐全',
      attachmentFileIds: [shotId],
    });
    expect(res.statusCode).toBe(200);

    const detail = await stageDetail(orderId, 2);
    const attached = detail.files.find((file: { id: number }) => file.id === shotId);
    expect(attached.reviewId).toBe(detail.reviews[0].id);
    expect(attached.findingId).toBeNull();

    const deleted = await api(app, 'DELETE', `/api/files/${shotId}`, reviewerCookie);
    expect(deleted.statusCode).toBe(400);
  });

  it('审核截图不能用其他类别的文件，也不能重复关联；绑定失败时审核不生效', async () => {
    const orderId = await createOrder();
    await startAndSubmit(orderId, 2);

    const deliverable = await up(
      orderId,
      adminCookie,
      { category: 'deliverable', stageSeq: '2' },
      [{ name: 'a.txt', content: 'a' }],
    );
    const wrongCategory = await review(orderId, 2,{
      decision: 'approved',
      attachmentFileIds: [deliverable.json().files[0].id],
    });
    expect(wrongCategory.statusCode).toBe(400);
    expect(wrongCategory.json().error.message).toContain('类别');
    expect((await stageDetail(orderId, 2)).stage.status).toBe('pending_review');

    const shot = await up(
      orderId,
      reviewerCookie,
      { category: 'attachment' },
      [{ name: '审核截图.png', content: 'png', type: 'image/png' }],
    );
    const shotId = shot.json().files[0].id as number;
    const ok = await review(orderId, 2,{ decision: 'approved', attachmentFileIds: [shotId] });
    expect(ok.statusCode).toBe(200);

    // 已经绑定到审核记录的截图不能再挂到意见上（用管理员验证绑定规则，审核人此时已不能提意见）
    const stageId = (await stageDetail(orderId, 2)).stage.id as number;
    const again = await api(app, 'POST', `/api/stages/${stageId}/findings`, adminCookie, {
      severity: 'minor',
      content: 'x',
      attachmentFileIds: [shotId],
    });
    expect(again.statusCode).toBe(400);
  });

  it('确认凭证必须是本订单的凭证类文件，且不能重复使用', async () => {
    const orderId = await createOrder();
    const otherOrderId = await createOrder();
    // ③ 必须客户确认，先完成 ②
    for (const id of [orderId, otherOrderId]) {
      await startAndSubmit(id, 2);
      expect((await review(id, 2, { decision: 'approved' })).statusCode).toBe(200);
      await startAndSubmit(id, 3);
      expect((await review(id, 3, { decision: 'approved' })).statusCode).toBe(200);
    }

    const notEvidence = await up(
      orderId,
      adminCookie,
      { category: 'deliverable', stageSeq: '3' },
      [{ name: 'x.txt', content: 'x' }],
    );
    const wrongCategory = await confirm(orderId, 3, {
      decision: 'confirmed',
      customerName: '张工',
      channel: 'email',
      evidenceFileId: notEvidence.json().files[0].id,
    });
    expect(wrongCategory.statusCode).toBe(400);

    const evidence = await up(
      orderId,
      adminCookie,
      { category: 'evidence', stageSeq: '3' },
      [{ name: '邮件截图.png', content: 'png' }],
    );
    const evidenceId = evidence.json().files[0].id as number;

    // 别的订单不能拿来当凭证
    const foreign = await confirm(otherOrderId, 3, {
      decision: 'confirmed',
      customerName: '张工',
      channel: 'email',
      evidenceFileId: evidenceId,
    });
    expect(foreign.statusCode).toBe(400);

    const ok = await confirm(orderId, 3, {
      decision: 'confirmed',
      customerName: '张工',
      channel: 'email',
      evidenceFileId: evidenceId,
    });
    expect(ok.statusCode).toBe(200);

    const detail = await stageDetail(orderId, 3);
    const lastReview = detail.reviews[detail.reviews.length - 1];
    expect(lastReview.evidenceFileId).toBe(evidenceId);
    const stored = app.db.select().from(files).where(eq(files.id, evidenceId)).get();
    expect(stored?.reviewId).toBe(lastReview.id);
  });
});
