import { describe, expect, it } from 'vitest';
import {
  needsCustomerConfirm,
  nextStageStatus,
  type StageContext,
} from '../src/modules/workflow/state-machine.js';

const ctx = (overrides: Partial<StageContext> = {}): StageContext => ({
  seq: 1,
  customerConfirmMode: 'required',
  routingNeedsCustomerConfirm: false,
  hasOpenIssues: false,
  hasFindings: true,
  ...overrides,
});

describe('审核点状态机', () => {
  it('正常流转', () => {
    expect(nextStageStatus('not_started', 'start', ctx())).toBe('in_progress');
    expect(nextStageStatus('not_started', 'skip', ctx())).toBe('skipped');
    expect(nextStageStatus('in_progress', 'submit', ctx())).toBe('pending_review');
    expect(nextStageStatus('pending_review', 'reject', ctx())).toBe('rework');
    expect(nextStageStatus('rework', 'submit', ctx())).toBe('pending_review');
    expect(nextStageStatus('pending_confirm', 'confirm', ctx())).toBe('completed');
    expect(nextStageStatus('pending_confirm', 'customer_reject', ctx())).toBe('rework');
    expect(nextStageStatus('pending_review', 'approve', ctx())).toBe('pending_confirm');
  });

  it('不合法的操作被拒绝', () => {
    expect(() => nextStageStatus('not_started', 'approve', ctx())).toThrow();
    expect(() => nextStageStatus('completed', 'start', ctx())).toThrow();
    expect(() => nextStageStatus('skipped', 'submit', ctx())).toThrow();
    expect(() => nextStageStatus('pending_review', 'confirm', ctx())).toThrow();
    expect(() => nextStageStatus('in_progress', 'reject', ctx())).toThrow();
  });

  it('最终交付审核不能跳过', () => {
    expect(() => nextStageStatus('not_started', 'skip', ctx({ seq: 5 }))).toThrow(
      '最终交付审核不能跳过',
    );
  });

  it('变更可以把已结束的环节重开为整改中', () => {
    expect(nextStageStatus('completed', 'reopen', ctx())).toBe('rework');
    expect(nextStageStatus('skipped', 'reopen', ctx())).toBe('rework');
    expect(nextStageStatus('pending_confirm', 'reopen', ctx())).toBe('rework');
    expect(() => nextStageStatus('in_progress', 'reopen', ctx())).toThrow();
    expect(() => nextStageStatus('not_started', 'reopen', ctx())).toThrow();
  });

  it('退回必须带审核意见', () => {
    expect(() => nextStageStatus('pending_review', 'reject', ctx({ hasFindings: false }))).toThrow(
      '退回时必须至少提一条审核意见',
    );
  });

  it('审核通过后的去向取决于客户确认模式', () => {
    expect(needsCustomerConfirm(ctx({ customerConfirmMode: 'required' }))).toBe(true);
    expect(needsCustomerConfirm(ctx({ customerConfirmMode: 'on_issue' }))).toBe(false);
    expect(needsCustomerConfirm(ctx({ customerConfirmMode: 'on_issue', hasOpenIssues: true }))).toBe(
      true,
    );
    expect(needsCustomerConfirm(ctx({ customerConfirmMode: 'optional' }))).toBe(false);
    expect(
      needsCustomerConfirm(ctx({ customerConfirmMode: 'optional', routingNeedsCustomerConfirm: true })),
    ).toBe(true);
    expect(needsCustomerConfirm(ctx({ customerConfirmMode: 'none' }))).toBe(false);

    expect(
      nextStageStatus('pending_review', 'approve', ctx({ customerConfirmMode: 'on_issue' })),
    ).toBe('completed');
    expect(
      nextStageStatus(
        'pending_review',
        'approve',
        ctx({ customerConfirmMode: 'on_issue', hasOpenIssues: true }),
      ),
    ).toBe('pending_confirm');
  });
});
