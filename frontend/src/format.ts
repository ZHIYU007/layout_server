import dayjs from 'dayjs';
import type {
  ChangeType,
  FileCategory,
  FindingStatus,
  OrderStatus,
  OrderWarning,
  Severity,
  StageStatus,
} from './types';

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  draft: '草稿',
  pending_assign: '待派单',
  in_progress: '进行中',
  pending_accept: '待验收',
  completed: '已完成',
  suspended: '已挂起',
  cancelled: '已取消',
};

export const ORDER_STATUS_COLOR: Record<OrderStatus, string> = {
  draft: 'default',
  pending_assign: 'warning',
  in_progress: 'processing',
  pending_accept: 'purple',
  completed: 'success',
  suspended: 'orange',
  cancelled: 'error',
};

export const STAGE_STATUS_LABEL: Record<StageStatus, string> = {
  not_started: '未开始',
  in_progress: '进行中',
  pending_review: '待审核',
  pending_confirm: '待客户确认',
  rework: '整改中',
  completed: '已完成',
  skipped: '已跳过',
};

export const STAGE_STATUS_COLOR: Record<StageStatus, string> = {
  not_started: 'default',
  in_progress: 'processing',
  pending_review: 'warning',
  pending_confirm: 'purple',
  rework: 'error',
  completed: 'success',
  skipped: 'default',
};

export const SEVERITY_LABEL: Record<Severity, string> = {
  critical: '致命',
  major: '严重',
  minor: '建议',
};

export const SEVERITY_COLOR: Record<Severity, string> = {
  critical: 'red',
  major: 'orange',
  minor: 'blue',
};

export const FINDING_STATUS_LABEL: Record<FindingStatus, string> = {
  open: '待整改',
  resolved: '已整改',
  closed: '已关闭',
};

export const FINDING_STATUS_COLOR: Record<FindingStatus, string> = {
  open: 'error',
  resolved: 'processing',
  closed: 'success',
};

export const REASON_LABEL: Record<string, string> = {
  design_error: '设计错误',
  unclear_requirement: '需求不清',
  customer_change: '客户变更',
  spec_violation: '规范不符',
  other: '其他',
};

export const CHANNEL_LABEL: Record<string, string> = {
  system: '系统内',
  email: '邮件',
  wechat: '微信',
  phone: '电话',
  meeting: '会议',
  other: '其他',
};

export const ACTION_LABEL: Record<string, string> = {
  create: '创建订单',
  submit: '提交',
  assign: '派单',
  suspend: '挂起',
  resume: '恢复',
  restore: '恢复订单',
  cancel: '取消',
  start: '开始',
  skip: '跳过',
  resubmit: '重新提交',
  approve: '审核通过',
  reject: '审核退回',
  confirm: '客户确认',
  customer_reject: '客户退回',
  reopen: '变更重开',
  change: '交期变更',
};

export const CHANGE_TYPE_LABEL: Record<ChangeType, string> = {
  schematic: '原理图变更',
  requirement: '需求变更',
  other: '其他',
};

export const ROLE_LABEL: Record<string, string> = {
  admin: '管理员',
  sales: '销售',
  reviewer: '审核工程师',
  designer: '设计师',
};

/** 审核意见的可见范围 */
export const VISIBILITY_LABEL: Record<string, string> = {
  internal: '仅内部',
  designer: '对设计师可见',
  customer: '对客户可见',
};

/** 表格的空状态文案。这个版本的 Ant Design 表格不读语言包里的空状态，需要显式指定 */
export const TABLE_LOCALE = { emptyText: '暂无数据' };

export const FILE_CATEGORY_LABEL: Record<FileCategory, string> = {
  input: '输入资料',
  deliverable: '交付物',
  evidence: '确认凭证',
  attachment: '意见附件',
  other: '其他',
};

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp']);
const PREVIEW_EXTENSIONS = new Set([...IMAGE_EXTENSIONS, 'pdf']);

export function isImageFile(file: { fileExt: string | null }): boolean {
  return file.fileExt !== null && IMAGE_EXTENSIONS.has(file.fileExt);
}

export function isPreviewable(file: { fileExt: string | null }): boolean {
  return file.fileExt !== null && PREVIEW_EXTENSIONS.has(file.fileExt);
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function formatDateTime(value: string | null): string {
  return value ? dayjs(value).format('YYYY-MM-DD HH:mm') : '—';
}

export function formatMoney(cents: number | null): string {
  if (cents === null) return '—';
  return `¥${(cents / 100).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/** 距今天的天数：负数表示已过期 */
export function daysFromToday(dateStr: string | null): number | null {
  if (!dateStr) return null;
  return dayjs(dateStr).startOf('day').diff(dayjs().startOf('day'), 'day');
}

export function deadlineText(dateStr: string | null): string {
  const days = daysFromToday(dateStr);
  if (days === null) return '';
  if (days < 0) return `超期 ${-days} 天`;
  if (days === 0) return '今天到期';
  return `剩 ${days} 天`;
}

export function warningTag(warning: OrderWarning, promisedDate: string | null) {
  if (warning === 'overdue') return { color: 'red', text: deadlineText(promisedDate) };
  if (warning === 'due_soon') return { color: 'orange', text: deadlineText(promisedDate) };
  return null;
}
