import { randomBytes } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { hashPassword } from '../core/password.js';
import type { Db } from './index.js';
import {
  permissions,
  rolePermissions,
  roles,
  stageTemplates,
  sysConfigs,
  userRoles,
  users,
} from './schema/index.js';

export const PERMISSIONS = [
  { code: 'customer:view', name: '查看客户', module: '客户' },
  { code: 'customer:create', name: '新建客户', module: '客户' },
  { code: 'customer:edit', name: '编辑客户', module: '客户' },
  { code: 'customer:delete', name: '删除客户', module: '客户' },
  { code: 'contact:manage', name: '维护联系人', module: '客户' },
  { code: 'followup:manage', name: '维护跟进记录', module: '客户' },
  { code: 'order:view', name: '查看订单', module: '订单' },
  { code: 'order:create', name: '新建订单', module: '订单' },
  { code: 'order:edit', name: '编辑订单', module: '订单' },
  { code: 'order:assign', name: '派单', module: '订单' },
  { code: 'order:suspend', name: '挂起与恢复', module: '订单' },
  { code: 'order:cancel', name: '取消订单', module: '订单' },
  { code: 'order:export', name: '导出订单', module: '订单' },
  { code: 'order:view_amount', name: '查看订单金额', module: '订单' },
  { code: 'order:view_cost', name: '查看设计成本', module: '订单' },
  { code: 'stage:start', name: '开始环节', module: '审核点' },
  { code: 'stage:skip', name: '跳过环节', module: '审核点' },
  { code: 'stage:submit', name: '提交环节', module: '审核点' },
  { code: 'stage:review', name: '审核环节', module: '审核点' },
  { code: 'stage:confirm', name: '代录客户确认', module: '审核点' },
  { code: 'finding:create', name: '提审核意见', module: '审核点' },
  { code: 'finding:resolve', name: '填写整改说明', module: '审核点' },
  { code: 'finding:close', name: '关闭审核意见', module: '审核点' },
  { code: 'file:upload', name: '上传文件', module: '文件' },
  { code: 'file:download', name: '下载与预览文件', module: '文件' },
  { code: 'file:delete', name: '删除本人未提交文件', module: '文件' },
  { code: 'file:restore', name: '恢复回收站文件', module: '文件' },
  { code: 'vendor:view', name: '查看设计公司', module: '设计公司' },
  { code: 'vendor:manage', name: '维护设计公司', module: '设计公司' },
  { code: 'report:view', name: '查看统计', module: '统计' },
  { code: 'system:users', name: '管理用户', module: '系统' },
  { code: 'system:roles', name: '管理角色权限', module: '系统' },
  { code: 'system:config', name: '管理系统配置', module: '系统' },
  { code: 'system:audit', name: '查看操作日志', module: '系统' },
] as const;

const ALL_PERMISSION_CODES = PERMISSIONS.map((p) => p.code);

export const ROLES = [
  {
    code: 'admin',
    name: '系统管理员',
    description: '全部权限',
    permissions: ALL_PERMISSION_CODES,
  },
  {
    code: 'sales',
    name: '销售',
    description: '管理本人负责的客户与订单',
    permissions: [
      'customer:view',
      'customer:create',
      'customer:edit',
      'contact:manage',
      'followup:manage',
      'order:view',
      'order:create',
      'order:edit',
      'order:export',
      'order:view_amount',
      'stage:submit',
      'stage:confirm',
      'finding:resolve',
      'file:upload',
      'file:download',
      'file:delete',
      'vendor:view',
      'report:view',
    ],
  },
  {
    code: 'pm',
    name: '项目经理',
    description: '订单全生命周期管理',
    permissions: [
      'customer:view',
      'customer:create',
      'customer:edit',
      'contact:manage',
      'followup:manage',
      'order:view',
      'order:create',
      'order:edit',
      'order:assign',
      'order:suspend',
      'order:cancel',
      'order:export',
      'order:view_amount',
      'order:view_cost',
      'stage:start',
      'stage:skip',
      'stage:submit',
      'stage:confirm',
      'finding:create',
      'finding:resolve',
      'finding:close',
      'file:upload',
      'file:download',
      'file:delete',
      'vendor:view',
      'vendor:manage',
      'report:view',
      'system:audit',
    ],
  },
  {
    code: 'reviewer',
    name: '审核工程师',
    description: '审核各环节提交物',
    permissions: [
      'customer:view',
      'order:view',
      'stage:review',
      'finding:create',
      'finding:close',
      'file:upload',
      'file:download',
      'file:delete',
      'vendor:view',
    ],
  },
] as const;

/** 5 个审核点的模板，内容见《02 第一期详细设计》第 5 章 */
export const STAGE_TEMPLATES = [
  {
    code: 'schematic_confirm',
    seq: 1,
    name: '原理图定稿确认',
    description: '客户提供原理图，我方核对，客户确认定稿',
    submitRole: 'sales',
    customerConfirmMode: 'required',
    defaultDays: 2,
    deliverables: ['原理图源文件', '原理图 PDF'],
    checklist: [
      '是客户定稿版本，版本号与日期已标注',
      '与项目需求一致，无缺页',
      '器件封装齐全，Layout 可实现',
      'ERC 无致命错误',
      '疑问已向客户提出并得到答复',
    ],
  },
  {
    code: 'data_check',
    seq: 2,
    name: 'Layout 前数据确认',
    description: '核对 Layout 所需的全部输入资料',
    submitRole: 'pm',
    customerConfirmMode: 'on_issue',
    defaultDays: 2,
    deliverables: ['Layout 输入核对表'],
    checklist: [
      '原理图、网表、BOM 版本一致',
      '封装与 datasheet 一致，3D 模型齐全',
      '板框、安装孔、禁布区、结构图明确',
      '接口位置与结构约束明确',
      '叠层、阻抗、特殊工艺要求明确',
      '缺项已列出并通知客户',
    ],
  },
  {
    code: 'placement',
    seq: 3,
    name: '布局完成确认',
    description: '设计公司完成布局，PM 代为提交',
    submitRole: 'pm',
    customerConfirmMode: 'required',
    defaultDays: 7,
    deliverables: ['PCB 文件', '布局图', '3D 预览图'],
    checklist: [
      '结构件与接口位置符合结构图',
      '发热器件分布合理，散热路径可行',
      '数字 / 模拟 / 电源分区清晰',
      '关键器件就近，去耦电容靠近引脚',
      '3D 无干涉',
      '可制造、可装配（间距、方向、拼板）',
      '布局说明已填写',
    ],
  },
  {
    code: 'routing',
    seq: 4,
    name: '布线完成确认',
    description: '设计公司完成布线，PM 代为提交',
    submitRole: 'pm',
    customerConfirmMode: 'optional',
    defaultDays: 7,
    deliverables: ['PCB 文件', 'DRC 报告'],
    checklist: [
      'DRC 通过，无致命与严重错误',
      '差分、等长、阻抗满足要求',
      '电源与地线宽、过孔数量满足载流',
      '高速信号回流路径连续',
      'EMC 处理（包地、滤波）到位',
      '丝印、阻焊、钢网符合要求',
    ],
  },
  {
    code: 'delivery',
    seq: 5,
    name: '最终交付审核',
    description: '内部终审后交付客户，客户验收确认',
    submitRole: 'pm',
    customerConfirmMode: 'required',
    defaultDays: 2,
    deliverables: [
      'Gerber',
      '钻孔文件',
      '坐标文件',
      '装配图',
      'BOM',
      '原理图 PDF',
      'PCB 源文件',
      'DRC 报告',
      '制造说明',
    ],
    checklist: [
      '交付包文件齐全，版本与源文件一致',
      'Gerber、钻孔、坐标与 PCB 源文件对应',
      'BOM、装配图、坐标三者器件一致',
      '叠层与阻抗说明齐全',
      '客户特殊要求逐条核对',
      '文件命名与打包规范',
    ],
  },
] as const;

export const DEFAULT_CONFIGS = [
  { key: 'sales_data_scope', value: 'own', description: '销售的数据范围：own 本人客户，all 全部' },
  { key: 'max_upload_mb', value: '1024', description: '单文件上传上限（MB）' },
  { key: 'due_soon_days', value: '2', description: '到期前多少天显示即将到期' },
  { key: 'order_no_prefix', value: 'SO', description: '订单号前缀' },
] as const;

export interface SeedOptions {
  adminPassword?: string;
}

export interface SeedResult {
  /** 仅当本次新建了管理员账号时返回初始密码 */
  adminPassword?: string;
}

/**
 * 幂等：重复执行不会破坏已有数据。
 * 角色权限只在角色首次创建时写入，之后由管理员在界面维护，不被种子覆盖。
 */
export async function seed(db: Db, options: SeedOptions = {}): Promise<SeedResult> {
  db.transaction((tx) => {
    tx.insert(permissions)
      .values(PERMISSIONS.map((p) => ({ code: p.code, name: p.name, module: p.module })))
      .onConflictDoUpdate({
        target: permissions.code,
        set: { name: sql`excluded.name`, module: sql`excluded.module` },
      })
      .run();

    const permissionIdByCode = new Map(
      tx
        .select()
        .from(permissions)
        .all()
        .map((p) => [p.code, p.id]),
    );

    for (const role of ROLES) {
      const existing = tx.select().from(roles).where(eq(roles.code, role.code)).get();
      if (existing) {
        tx.update(roles)
          .set({ name: role.name, description: role.description })
          .where(eq(roles.id, existing.id))
          .run();
        continue;
      }
      const inserted = tx
        .insert(roles)
        .values({ code: role.code, name: role.name, description: role.description })
        .returning({ id: roles.id })
        .get();
      const rows = role.permissions
        .map((code) => ({ roleId: inserted.id, permissionId: permissionIdByCode.get(code) }))
        .filter((row): row is { roleId: number; permissionId: number } => row.permissionId !== undefined);
      if (rows.length > 0) {
        tx.insert(rolePermissions).values(rows).run();
      }
    }

    tx.insert(stageTemplates)
      .values(
        STAGE_TEMPLATES.map((t) => ({
          ...t,
          deliverables: [...t.deliverables],
          checklist: [...t.checklist],
          isActive: true,
        })),
      )
      .onConflictDoUpdate({
        target: stageTemplates.code,
        set: {
          seq: sql`excluded.seq`,
          name: sql`excluded.name`,
          description: sql`excluded.description`,
          submitRole: sql`excluded.submit_role`,
          customerConfirmMode: sql`excluded.customer_confirm_mode`,
          defaultDays: sql`excluded.default_days`,
          deliverables: sql`excluded.deliverables_json`,
          checklist: sql`excluded.checklist_json`,
        },
      })
      .run();

    tx.insert(sysConfigs)
      .values(DEFAULT_CONFIGS.map((c) => ({ ...c })))
      .onConflictDoNothing()
      .run();
  });

  const admin = db.select().from(users).where(eq(users.username, 'admin')).get();
  if (admin) return {};

  const password = options.adminPassword ?? randomBytes(12).toString('base64url');
  const passwordHash = await hashPassword(password);
  db.transaction((tx) => {
    const inserted = tx
      .insert(users)
      .values({
        username: 'admin',
        passwordHash,
        realName: '系统管理员',
        mustChangePassword: true,
      })
      .returning({ id: users.id })
      .get();
    const adminRole = tx.select().from(roles).where(eq(roles.code, 'admin')).get();
    if (adminRole) {
      tx.insert(userRoles).values({ userId: inserted.id, roleId: adminRole.id }).run();
    }
  });

  return { adminPassword: password };
}
