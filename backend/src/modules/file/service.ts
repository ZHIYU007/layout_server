import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { finished } from 'node:stream/promises';
import type { MultipartFile } from '@fastify/multipart';
import { and, asc, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../core/auth.js';
import { writeAudit } from '../../core/audit.js';
import { getConfigInt } from '../../core/config.js';
import { AppError, badRequest, conflict, forbidden, notFound } from '../../core/errors.js';
import { hasRole } from '../../core/rbac.js';
import { dataScope } from '../../core/scope.js';
import type { FileStorage } from '../../core/storage.js';
import type { Db, DbExecutor } from '../../db/index.js';
import {
  FILE_CATEGORIES,
  files,
  orderStages,
  reviewFindings,
  reviews,
  stageSubmissions,
  stageTemplates,
  users,
} from '../../db/schema/index.js';
import { loadOrder, type RequestMeta } from '../order/service.js';

export type FileCategory = (typeof FILE_CATEGORIES)[number];
export type FileRow = typeof files.$inferSelect;
type StageRow = typeof orderStages.$inferSelect;

/** 不允许上传的可执行文件 */
const BLOCKED_EXTENSIONS = new Set([
  'exe',
  'bat',
  'cmd',
  'ps1',
  'msi',
  'vbs',
  'js',
  'dll',
  'com',
  'scr',
  'jar',
  'reg',
  'sh',
]);

/** 可以在浏览器里直接预览的类型。SVG 能内嵌脚本，不在列 */
const PREVIEW_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  pdf: 'application/pdf',
};

/** 提交环节时随提交记录一起归档的类别 */
const SUBMITTABLE_CATEGORIES: FileCategory[] = ['deliverable', 'input', 'other'];

export function extensionOf(name: string): string {
  const ext = path.extname(name).toLowerCase();
  return ext.startsWith('.') ? ext.slice(1) : ext;
}

export function previewTypeOf(file: FileRow): string | null {
  return PREVIEW_TYPES[file.fileExt ?? ''] ?? null;
}

export function maxUploadBytes(db: DbExecutor): number {
  return getConfigInt(db, 'max_upload_mb', 1024) * 1024 * 1024;
}

/** 文件名只保留基本名，并去掉路径分隔符和控制字符 */
function safeName(name: string): string {
  const base = path.basename(name.replace(/\\/g, '/')).trim();
  const cleaned = base.replace(/[\x00-\x1f<>:"|?*]/g, '_');
  return cleaned.slice(0, 200) || '未命名文件';
}

// ---- 查询 ----

function fileColumns() {
  return {
    id: files.id,
    orderId: files.orderId,
    orderStageId: files.orderStageId,
    submissionId: files.submissionId,
    findingId: files.findingId,
    reviewId: files.reviewId,
    changeId: files.changeId,
    category: files.category,
    originalName: files.originalName,
    fileExt: files.fileExt,
    fileSize: files.fileSize,
    sha256: files.sha256,
    version: files.version,
    isLatest: files.isLatest,
    uploadedBy: files.uploadedBy,
    uploadedByName: users.realName,
    uploadedAt: files.uploadedAt,
    stageSeq: orderStages.seq,
    stageName: orderStages.name,
    round: stageSubmissions.round,
  };
}

export interface FileDto {
  id: number;
  orderId: number;
  orderStageId: number | null;
  submissionId: number | null;
  findingId: number | null;
  reviewId: number | null;
  changeId: number | null;
  category: FileCategory;
  originalName: string;
  fileExt: string | null;
  fileSize: number;
  sha256: string;
  version: number;
  isLatest: boolean;
  uploadedBy: number;
  uploadedByName: string | null;
  uploadedAt: Date;
  stageSeq: number | null;
  stageName: string | null;
  round: number | null;
}

function queryFiles(db: DbExecutor, where: SQL | undefined): FileDto[] {
  return db
    .select(fileColumns())
    .from(files)
    .leftJoin(users, eq(files.uploadedBy, users.id))
    .leftJoin(orderStages, eq(files.orderStageId, orderStages.id))
    .leftJoin(stageSubmissions, eq(files.submissionId, stageSubmissions.id))
    .where(where)
    .orderBy(asc(files.id))
    .all();
}

export function listOrderFiles(db: DbExecutor, user: AuthUser, orderId: number) {
  loadOrder(db, user, orderId);
  const items = queryFiles(db, and(eq(files.orderId, orderId), eq(files.isDeleted, false)));
  const scope = dataScope(db, user);
  return {
    items:
      scope === 'designer'
        ? designerVisibleFiles(db, items)
        : scope === 'reviewer'
          ? reviewerVisibleFiles(items)
          : items,
  };
}

/** 审核人看不到客户确认凭证：截图里可能有客户信息 */
export function reviewerVisibleFiles<T extends { category: FileCategory }>(list: T[]): T[] {
  return list.filter((file) => file.category !== 'evidence');
}

/** 设计师能看到的文件：输入资料、交付物、审核说明的截图、对设计师可见意见的截图 */
function designerCanSee(
  db: DbExecutor,
  file: { category: FileCategory; findingId: number | null },
): boolean {
  if (file.category === 'evidence' || file.category === 'other') return false;
  if (file.findingId === null) return true;
  const finding = db
    .select({ visibility: reviewFindings.visibility })
    .from(reviewFindings)
    .where(eq(reviewFindings.id, file.findingId))
    .get();
  return finding?.visibility === 'designer';
}

export function designerVisibleFiles<
  T extends { category: FileCategory; findingId: number | null },
>(db: DbExecutor, list: T[]): T[] {
  return list.filter((file) => designerCanSee(db, file));
}

/**
 * 环节下的全部文件：已随提交归档的、还没提交的，以及关联到本环节审核意见和审核记录的附件。
 * 附件上传时可能没有指定环节，所以不能只按环节字段查。
 */
export function listStageFiles(db: DbExecutor, stageId: number): FileDto[] {
  const findingIds = db
    .select({ id: reviewFindings.id })
    .from(reviewFindings)
    .where(eq(reviewFindings.orderStageId, stageId))
    .all()
    .map((row) => row.id);
  const reviewIds = db
    .select({ id: reviews.id })
    .from(reviews)
    .where(eq(reviews.orderStageId, stageId))
    .all()
    .map((row) => row.id);

  return queryFiles(
    db,
    and(
      eq(files.isDeleted, false),
      or(
        eq(files.orderStageId, stageId),
        findingIds.length > 0 ? inArray(files.findingId, findingIds) : undefined,
        reviewIds.length > 0 ? inArray(files.reviewId, reviewIds) : undefined,
      ),
    ),
  );
}

/** 变更单的附件：新的原理图、新的要求文件 */
export function listChangeFiles(db: DbExecutor, user: AuthUser, changeId: number): FileDto[] {
  const items = queryFiles(db, and(eq(files.changeId, changeId), eq(files.isDeleted, false)));
  const scope = dataScope(db, user);
  return scope === 'designer'
    ? designerVisibleFiles(db, items)
    : scope === 'reviewer'
      ? reviewerVisibleFiles(items)
      : items;
}

/** 读取文件前先取元数据并校验订单访问权限 */
export function loadFile(db: DbExecutor, user: AuthUser, fileId: number) {
  const file = db.select().from(files).where(eq(files.id, fileId)).get();
  if (!file || file.isDeleted) throw notFound('文件不存在');
  const order = loadOrder(db, user, file.orderId);
  const scope = dataScope(db, user);
  if (scope === 'designer' && !designerCanSee(db, file)) throw notFound('文件不存在');
  if (scope === 'reviewer' && file.category === 'evidence') throw notFound('文件不存在');
  return { file, order };
}

// ---- 上传 ----

export interface ReceivedFile {
  tempPath: string;
  originalName: string;
  size: number;
  sha256: string;
}

/** 把一个上传分片流式写入临时文件，同时计算 sha256 */
export async function receiveFile(part: MultipartFile, tempDir: string): Promise<ReceivedFile> {
  await mkdir(tempDir, { recursive: true });
  const tempPath = path.join(tempDir, `${randomUUID()}.part`);
  const hash = createHash('sha256');
  const output = createWriteStream(tempPath);
  let size = 0;

  try {
    for await (const chunk of part.file) {
      const buffer = chunk as Buffer;
      hash.update(buffer);
      size += buffer.length;
      if (!output.write(buffer)) await once(output, 'drain');
    }
    output.end();
    await finished(output);
  } catch (error) {
    output.destroy();
    await rm(tempPath, { force: true });
    throw error;
  }

  // 超过大小上限时流会被截断
  if (part.file.truncated) {
    await rm(tempPath, { force: true });
    throw new AppError(413, 'FILE_TOO_LARGE', '文件超过大小限制');
  }

  return { tempPath, originalName: safeName(part.filename), size, sha256: hash.digest('hex') };
}

export interface UploadInput {
  category: string;
  stageSeq?: number;
}

/** 同一版本键（订单 + 环节 + 类别 + 原始文件名）已用到的最大版本号 */
function maxVersion(
  db: DbExecutor,
  orderId: number,
  stageId: number | null,
  category: FileCategory,
  originalName: string,
): number {
  const row = db
    .select({ value: sql<number>`coalesce(max(${files.version}), 0)` })
    .from(files)
    .where(
      and(
        eq(files.orderId, orderId),
        stageId === null ? isNull(files.orderStageId) : eq(files.orderStageId, stageId),
        eq(files.category, category),
        eq(files.originalName, originalName),
      ),
    )
    .get();
  return row?.value ?? 0;
}

/**
 * 接收一批已写入临时文件的文件：校验、落盘、写元数据。
 * 元数据在一个事务里写入；失败时把已落盘的文件删掉。
 */
export async function uploadFiles(
  db: Db,
  storage: FileStorage,
  actor: AuthUser,
  orderId: number,
  input: UploadInput,
  received: ReceivedFile[],
  meta: RequestMeta,
): Promise<FileDto[]> {
  const order = loadOrder(db, actor, orderId);

  const category = input.category as FileCategory;
  if (!FILE_CATEGORIES.includes(category)) throw badRequest('文件类别不正确');
  if (received.length === 0) throw badRequest('没有收到文件');

  let stage: StageRow | null = null;
  if (input.stageSeq !== undefined) {
    stage =
      db
        .select()
        .from(orderStages)
        .where(and(eq(orderStages.orderId, orderId), eq(orderStages.seq, input.stageSeq)))
        .get() ?? null;
    if (!stage) throw notFound('环节不存在');
  }

  // 设计师只能往自己负责的环节上传交付物和整改截图
  if (dataScope(db, actor) === 'designer') {
    if (category !== 'deliverable' && category !== 'attachment') {
      throw forbidden('设计师只能上传交付物和整改截图');
    }
    const template = stage
      ? db
          .select({ submitRole: stageTemplates.submitRole })
          .from(stageTemplates)
          .where(eq(stageTemplates.id, stage.templateId))
          .get()
      : null;
    if (!stage || template?.submitRole !== 'designer') {
      throw forbidden('只能上传到自己负责的环节');
    }
  }

  const maxBytes = maxUploadBytes(db);
  const plannedVersions = new Map<string, number>();
  const prepared: (ReceivedFile & { key: string; version: number })[] = [];
  const committed: string[] = [];

  try {
    for (const file of received) {
      if (file.size === 0) throw badRequest(`文件「${file.originalName}」是空的`);
      if (file.size > maxBytes) {
        throw new AppError(413, 'FILE_TOO_LARGE', `文件「${file.originalName}」超过大小限制`);
      }
      const ext = extensionOf(file.originalName);
      if (BLOCKED_EXTENSIONS.has(ext)) throw badRequest(`不允许上传 .${ext} 类型的文件`);

      // 同一订单里内容相同的文件只保留一份
      const duplicate = db
        .select({ originalName: files.originalName })
        .from(files)
        .where(
          and(
            eq(files.orderId, orderId),
            eq(files.sha256, file.sha256),
            eq(files.isDeleted, false),
          ),
        )
        .get();
      if (duplicate) {
        throw conflict(`「${file.originalName}」与已有文件「${duplicate.originalName}」内容相同，无需重复上传`);
      }

      // 版本键 = 订单 + 环节 + 类别 + 原始文件名。同名的旧版本不再是最新的
      const versionKey = `${stage?.id ?? ''}|${category}|${file.originalName}`;
      const version =
        Math.max(
          maxVersion(db, orderId, stage?.id ?? null, category, file.originalName),
          plannedVersions.get(versionKey) ?? 0,
        ) + 1;
      plannedVersions.set(versionKey, version);

      const round = stage ? stage.round + 1 : 0;
      const prefix = stage
        ? `orders/${order.orderNo}/stage-${stage.seq}/r${round}`
        : `orders/${order.orderNo}/order`;
      const key = `${prefix}/v${version}/${randomUUID()}_${file.originalName}`;
      await storage.commit(file.tempPath, key);
      committed.push(key);
      prepared.push({ ...file, key, version });
    }

    const ids = db.transaction((tx) => {
      const insertedIds: number[] = [];
      for (const file of prepared) {
        tx.update(files)
          .set({ isLatest: false })
          .where(
            and(
              eq(files.orderId, orderId),
              stage ? eq(files.orderStageId, stage.id) : isNull(files.orderStageId),
              eq(files.category, category),
              eq(files.originalName, file.originalName),
            ),
          )
          .run();

        const row = tx
          .insert(files)
          .values({
            orderId,
            orderStageId: stage?.id ?? null,
            category,
            originalName: file.originalName,
            relativePath: file.key,
            fileExt: extensionOf(file.originalName) || null,
            fileSize: file.size,
            sha256: file.sha256,
            storageKey: file.key,
            version: file.version,
            isLatest: true,
            uploadedBy: actor.id,
            uploadedAt: new Date(),
          })
          .returning({ id: files.id })
          .get();
        insertedIds.push(row.id);

        writeAudit(tx, {
          actorId: actor.id,
          actorName: actor.realName,
          action: 'file.upload',
          entityType: 'file',
          entityId: row.id,
          after: {
            orderId,
            stageSeq: stage?.seq ?? null,
            category,
            originalName: file.originalName,
            version: file.version,
            size: file.size,
          },
          ...meta,
        });
      }
      return insertedIds;
    });

    return queryFiles(db, inArray(files.id, ids));
  } catch (error) {
    for (const key of committed) await storage.remove(key).catch(() => undefined);
    throw error;
  }
}

/** 只能删除自己上传的、还没随提交或审核记录归档的文件。删除是软删除，文件进回收站 */
export function deleteFile(db: Db, actor: AuthUser, fileId: number, meta: RequestMeta): void {
  const { file } = loadFile(db, actor, fileId);
  if (
    file.submissionId !== null ||
    file.findingId !== null ||
    file.reviewId !== null ||
    file.changeId !== null
  ) {
    throw badRequest('文件已随提交、审核记录或变更单归档，不能删除');
  }
  if (file.uploadedBy !== actor.id && !hasRole(actor, 'admin')) {
    throw forbidden('只能删除自己上传的文件');
  }

  db.transaction((tx) => {
    tx.update(files)
      .set({ isDeleted: true, isLatest: false, deletedBy: actor.id, deletedAt: new Date() })
      .where(eq(files.id, fileId))
      .run();
    writeAudit(tx, {
      actorId: actor.id,
      actorName: actor.realName,
      action: 'file.delete',
      entityType: 'file',
      entityId: fileId,
      before: { orderId: file.orderId, originalName: file.originalName, version: file.version },
      ...meta,
    });
  });
}

export function recordFileRead(
  db: DbExecutor,
  actor: AuthUser,
  file: FileRow,
  action: 'file.download' | 'file.preview',
  meta: RequestMeta,
): void {
  writeAudit(db, {
    actorId: actor.id,
    actorName: actor.realName,
    action,
    entityType: 'file',
    entityId: file.id,
    after: { orderId: file.orderId, originalName: file.originalName, version: file.version },
    ...meta,
  });
}

// ---- 供审核流程调用 ----

/** 环节下还没随提交归档的文件 */
export function unboundStageFiles(db: DbExecutor, orderId: number, stageId: number): FileRow[] {
  return db
    .select()
    .from(files)
    .where(
      and(
        eq(files.orderId, orderId),
        eq(files.orderStageId, stageId),
        isNull(files.submissionId),
        eq(files.isDeleted, false),
        inArray(files.category, SUBMITTABLE_CATEGORIES),
      ),
    )
    .all();
}

/** 提交环节时，把该环节还没归档的文件绑定到本次提交 */
export function bindStageFiles(
  tx: DbExecutor,
  orderId: number,
  stageId: number,
  submissionId: number,
): number {
  const result = tx
    .update(files)
    .set({ submissionId })
    .where(
      and(
        eq(files.orderId, orderId),
        eq(files.orderStageId, stageId),
        isNull(files.submissionId),
        eq(files.isDeleted, false),
        inArray(files.category, SUBMITTABLE_CATEGORIES),
      ),
    )
    .run();
  return result.changes;
}

/** 把事先上传的截图、附件绑定到审核意见上 */
export function bindAttachments(
  tx: DbExecutor,
  orderId: number,
  fileIds: number[],
  findingId: number,
  reviewId: number | null,
): void {
  const unique = [...new Set(fileIds)];
  if (unique.length === 0) return;

  const rows = tx
    .select()
    .from(files)
    .where(and(eq(files.orderId, orderId), inArray(files.id, unique), eq(files.isDeleted, false)))
    .all();
  if (rows.length !== unique.length) throw badRequest('附件不存在');
  for (const row of rows) {
    if (row.category !== 'attachment') throw badRequest('附件类别不正确');
    if (row.findingId !== null || row.reviewId !== null || row.changeId !== null) {
      throw badRequest('附件已关联到其他记录');
    }
  }

  tx.update(files).set({ findingId, reviewId }).where(inArray(files.id, unique)).run();
}

/** 把事先上传的截图绑定到内部审核记录上（审核说明的附件，不关联具体意见） */
export function bindReviewAttachments(
  tx: DbExecutor,
  orderId: number,
  fileIds: number[],
  reviewId: number,
): void {
  const unique = [...new Set(fileIds)];
  if (unique.length === 0) return;

  const rows = tx
    .select()
    .from(files)
    .where(and(eq(files.orderId, orderId), inArray(files.id, unique), eq(files.isDeleted, false)))
    .all();
  if (rows.length !== unique.length) throw badRequest('附件不存在');
  for (const row of rows) {
    if (row.category !== 'attachment') throw badRequest('附件类别不正确');
    if (row.findingId !== null || row.reviewId !== null || row.changeId !== null) {
      throw badRequest('附件已关联到其他记录');
    }
  }

  tx.update(files).set({ reviewId }).where(inArray(files.id, unique)).run();
}

/** 把事先上传的附件绑定到变更单上（新原理图、新要求文件） */
export function bindChangeAttachments(
  tx: DbExecutor,
  orderId: number,
  fileIds: number[],
  changeId: number,
): void {
  const unique = [...new Set(fileIds)];
  if (unique.length === 0) return;

  const rows = tx
    .select()
    .from(files)
    .where(and(eq(files.orderId, orderId), inArray(files.id, unique), eq(files.isDeleted, false)))
    .all();
  if (rows.length !== unique.length) throw badRequest('附件不存在');
  for (const row of rows) {
    if (row.category !== 'attachment') throw badRequest('附件类别不正确');
    if (row.findingId !== null || row.reviewId !== null || row.changeId !== null) {
      throw badRequest('附件已关联到其他记录');
    }
  }

  tx.update(files).set({ changeId }).where(inArray(files.id, unique)).run();
}

/**
 * 把关联订单（原订单）的一份最新文件复制到本订单，作为订单资料。
 * 物理文件在本订单的目录下重新落一份，不与原订单共用；复制过的文件重复调用时直接返回。
 */
export async function copyFileFromOrder(
  db: Db,
  storage: FileStorage,
  tempDir: string,
  actor: AuthUser,
  orderId: number,
  sourceOrderId: number,
  fileId: number,
  meta: RequestMeta,
): Promise<FileDto> {
  const order = loadOrder(db, actor, orderId);
  const source = loadOrder(db, actor, sourceOrderId);
  if (source.customerId !== order.customerId) throw badRequest('只能复制同一客户订单的文件');
  if (dataScope(db, actor) === 'designer') throw forbidden('设计师不能复制订单资料');

  const file = db
    .select()
    .from(files)
    .where(and(eq(files.id, fileId), eq(files.orderId, sourceOrderId), eq(files.isDeleted, false)))
    .get();
  if (!file) throw notFound('文件不存在');
  if (file.category !== 'input' && file.category !== 'deliverable') {
    throw badRequest('只能复制输入资料和交付物');
  }
  if (!file.isLatest) throw badRequest('只能复制最新版本');

  const existing = db
    .select({ id: files.id })
    .from(files)
    .where(and(eq(files.orderId, orderId), eq(files.sha256, file.sha256), eq(files.isDeleted, false)))
    .get();
  if (existing) return queryFiles(db, eq(files.id, existing.id))[0]!;

  await mkdir(tempDir, { recursive: true });
  const tempPath = path.join(tempDir, `${randomUUID()}.part`);
  const hash = createHash('sha256');
  let size = 0;

  try {
    const input = storage.createReadStream(file.storageKey);
    const output = createWriteStream(tempPath);
    for await (const chunk of input) {
      const buffer = chunk as Buffer;
      hash.update(buffer);
      size += buffer.length;
      if (!output.write(buffer)) await once(output, 'drain');
    }
    output.end();
    await finished(output);
    if (hash.digest('hex') !== file.sha256) {
      throw new AppError(500, 'INTERNAL_ERROR', '文件校验失败，请重新复制');
    }

    const version = maxVersion(db, orderId, null, 'input', file.originalName) + 1;
    const key = `orders/${order.orderNo}/order/v${version}/${randomUUID()}_${file.originalName}`;
    await storage.commit(tempPath, key);

    const id = db.transaction((tx) => {
      tx.update(files)
        .set({ isLatest: false })
        .where(
          and(
            eq(files.orderId, orderId),
            isNull(files.orderStageId),
            eq(files.category, 'input'),
            eq(files.originalName, file.originalName),
          ),
        )
        .run();
      const row = tx
        .insert(files)
        .values({
          orderId,
          orderStageId: null,
          category: 'input',
          originalName: file.originalName,
          relativePath: key,
          fileExt: file.fileExt,
          fileSize: size,
          sha256: file.sha256,
          storageKey: key,
          version,
          isLatest: true,
          uploadedBy: actor.id,
          uploadedAt: new Date(),
        })
        .returning({ id: files.id })
        .get();
      writeAudit(tx, {
        actorId: actor.id,
        actorName: actor.realName,
        action: 'file.copy',
        entityType: 'file',
        entityId: row.id,
        after: {
          orderId,
          sourceOrderId,
          sourceFileId: file.id,
          originalName: file.originalName,
          version,
        },
        ...meta,
      });
      return row.id;
    });

    return queryFiles(db, eq(files.id, id))[0]!;
  } catch (error) {
    await rm(tempPath, { force: true });
    throw error;
  }
}

/** 客户确认凭证：必须是本订单的凭证类文件，且还没被其他确认记录使用 */
export function loadEvidenceFile(db: DbExecutor, orderId: number, fileId: number): FileRow {
  const file = db.select().from(files).where(eq(files.id, fileId)).get();
  if (!file || file.isDeleted || file.orderId !== orderId) throw badRequest('确认凭证不存在');
  if (file.category !== 'evidence') throw badRequest('确认凭证类别不正确');
  if (file.reviewId !== null) throw badRequest('该凭证已用于其他确认记录');
  return file;
}

export function bindEvidence(tx: DbExecutor, fileId: number, reviewId: number): void {
  tx.update(files).set({ reviewId }).where(eq(files.id, fileId)).run();
}
