-- 环节 ① 原理图定稿确认不再需要（2026-12-17 决定）。
-- 模板保留但停用：现有订单的环节实例还引用它，新订单不再生成这个环节。
UPDATE stage_templates SET is_active = 0 WHERE code = 'schematic_confirm';
--> statement-breakpoint
-- 现有订单里还没结束的环节 ① 标记为已跳过，并记一条状态历史
INSERT INTO stage_histories (order_id, order_stage_id, from_status, to_status, action, operator_id, remark, created_at)
SELECT os.order_id, os.id, os.status, 'skipped', 'skip',
       (SELECT MIN(id) FROM users WHERE username = 'admin'),
       '环节已取消', unixepoch() * 1000
FROM order_stages os
JOIN stage_templates t ON t.id = os.template_id
WHERE t.code = 'schematic_confirm'
  AND os.status NOT IN ('completed', 'skipped')
  AND EXISTS (SELECT 1 FROM users WHERE username = 'admin');
--> statement-breakpoint
UPDATE order_stages
SET status = 'skipped', skip_reason = '环节已取消', completed_at = unixepoch() * 1000, updated_at = unixepoch() * 1000
WHERE template_id IN (SELECT id FROM stage_templates WHERE code = 'schematic_confirm')
  AND status NOT IN ('completed', 'skipped');
--> statement-breakpoint
-- 回写受影响订单的当前环节和状态（规则与 syncOrderProgress 一致）
UPDATE orders SET
  current_stage_seq = (
    SELECT MIN(os.seq) FROM order_stages os
    WHERE os.order_id = orders.id AND os.status NOT IN ('completed', 'skipped')
  ),
  status = CASE
    WHEN status NOT IN ('in_progress', 'pending_accept') THEN status
    WHEN NOT EXISTS (
      SELECT 1 FROM order_stages os
      WHERE os.order_id = orders.id AND os.status NOT IN ('completed', 'skipped')
    ) THEN 'completed'
    WHEN (
      SELECT MIN(os.seq) FROM order_stages os
      WHERE os.order_id = orders.id AND os.status NOT IN ('completed', 'skipped')
    ) = 5 AND (
      SELECT os.status FROM order_stages os WHERE os.order_id = orders.id AND os.seq = 5
    ) = 'pending_confirm' THEN 'pending_accept'
    ELSE 'in_progress'
  END,
  updated_at = unixepoch() * 1000
WHERE status IN ('in_progress', 'pending_accept', 'suspended')
  AND id IN (
    SELECT os.order_id FROM order_stages os
    JOIN stage_templates t ON t.id = os.template_id
    WHERE t.code = 'schematic_confirm'
  );
