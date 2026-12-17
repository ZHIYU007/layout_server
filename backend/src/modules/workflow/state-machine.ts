import { badRequest } from '../../core/errors.js';
import { CONFIRM_MODES, STAGE_STATUSES } from '../../db/schema/index.js';

export type StageStatus = (typeof STAGE_STATUSES)[number];
export type ConfirmMode = (typeof CONFIRM_MODES)[number];

export type StageAction =
  | 'start'
  | 'skip'
  | 'submit'
  | 'approve'
  | 'reject'
  | 'confirm'
  | 'customer_reject'
  /** 变更单生效：已结束或待客户确认的环节回到整改中 */
  | 'reopen';

export interface StageContext {
  seq: number;
  customerConfirmMode: ConfirmMode;
  /** 订单上勾选的"布线需客户确认" */
  routingNeedsCustomerConfirm: boolean;
  /** 环节 ①（Layout 前数据确认）是否有缺项需要客户确认 */
  hasOpenIssues: boolean;
  /** 退回时是否至少有一条审核意见 */
  hasFindings: boolean;
}

/** 状态转换表：当前状态 → 操作 → 下一状态 */
const TRANSITIONS: Record<StageStatus, Partial<Record<StageAction, StageStatus>>> = {
  not_started: { start: 'in_progress', skip: 'skipped' },
  in_progress: { submit: 'pending_review' },
  pending_review: { approve: 'pending_confirm', reject: 'rework' },
  pending_confirm: { confirm: 'completed', customer_reject: 'rework', reopen: 'rework' },
  rework: { submit: 'pending_review' },
  completed: { reopen: 'rework' },
  skipped: { reopen: 'rework' },
};

/** 内部审核通过后，是否还需要客户确认 */
export function needsCustomerConfirm(
  ctx: Pick<StageContext, 'customerConfirmMode' | 'routingNeedsCustomerConfirm' | 'hasOpenIssues'>,
): boolean {
  switch (ctx.customerConfirmMode) {
    case 'required':
      return true;
    case 'on_issue':
      return ctx.hasOpenIssues;
    case 'optional':
      return ctx.routingNeedsCustomerConfirm;
    default:
      return false;
  }
}

/**
 * 计算下一状态。不合法时抛出业务异常。
 * 这里只管"状态怎么变"，权限、前置环节、数据写入由服务层负责。
 */
export function nextStageStatus(
  current: StageStatus,
  action: StageAction,
  ctx: StageContext,
): StageStatus {
  const direct = TRANSITIONS[current][action];
  if (direct === undefined) throw badRequest('当前状态不能执行该操作');

  if (action === 'skip' && ctx.seq === 5) throw badRequest('最终交付审核不能跳过');
  if (action === 'reject' && !ctx.hasFindings) throw badRequest('退回时必须至少提一条审核意见');
  if (action === 'approve') return needsCustomerConfirm(ctx) ? 'pending_confirm' : 'completed';

  return direct;
}
