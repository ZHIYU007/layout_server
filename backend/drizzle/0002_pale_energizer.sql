-- 去掉设计公司：订单不再关联设计公司，改为关联设计师（designer_id 在 0003 里加）。
--
-- 为什么要手动控制事务：
--   迁移器把迁移包在事务里，事务内 PRAGMA foreign_keys=OFF 不生效。
--   在外键开启的情况下重建 orders 表，DROP TABLE orders 会级联删除
--   order_stages、files、stage_histories 以及它们的子表数据。
--   所以这里先提交迁移器的空事务，关掉外键，再开自己的事务；结束时留一个空事务，
--   迁移器随后的记录和 COMMIT 才能正常执行。
--   用 sqlite3 命令行手工执行本文件时，请先 BEGIN。
COMMIT;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
BEGIN;--> statement-breakpoint
CREATE TABLE `__new_orders` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`order_no` text(32) NOT NULL,
	`customer_id` integer NOT NULL,
	`contact_id` integer,
	`project_name` text(200) NOT NULL,
	`board_name` text(200) NOT NULL,
	`layer_count` integer,
	`board_size` text(50),
	`component_count` integer,
	`net_count` integer,
	`complexity` text,
	`eda_tool` text(50),
	`design_requirements` text,
	`stackup_requirements` text,
	`priority` text DEFAULT 'normal' NOT NULL,
	`order_amount_cents` integer,
	`cost_amount_cents` integer,
	`payment_status` text DEFAULT 'unpaid' NOT NULL,
	`promised_date` text,
	`sales_owner_id` integer NOT NULL,
	`pm_owner_id` integer,
	`reviewer_id` integer,
	`status` text DEFAULT 'draft' NOT NULL,
	`current_stage_seq` integer,
	`resume_status` text,
	`suspend_reason` text,
	`cancel_reason` text,
	`routing_needs_customer_confirm` integer DEFAULT false NOT NULL,
	`remark` text,
	`created_by` integer,
	`is_deleted` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sales_owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`pm_owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reviewer_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);--> statement-breakpoint
INSERT INTO `__new_orders`("id", "order_no", "customer_id", "contact_id", "project_name", "board_name", "layer_count", "board_size", "component_count", "net_count", "complexity", "eda_tool", "design_requirements", "stackup_requirements", "priority", "order_amount_cents", "cost_amount_cents", "payment_status", "promised_date", "sales_owner_id", "pm_owner_id", "reviewer_id", "status", "current_stage_seq", "resume_status", "suspend_reason", "cancel_reason", "routing_needs_customer_confirm", "remark", "created_by", "is_deleted", "created_at", "updated_at") SELECT "id", "order_no", "customer_id", "contact_id", "project_name", "board_name", "layer_count", "board_size", "component_count", "net_count", "complexity", "eda_tool", "design_requirements", "stackup_requirements", "priority", "order_amount_cents", "cost_amount_cents", "payment_status", "promised_date", "sales_owner_id", "pm_owner_id", "reviewer_id", "status", "current_stage_seq", "resume_status", "suspend_reason", "cancel_reason", "routing_needs_customer_confirm", "remark", "created_by", "is_deleted", "created_at", "updated_at" FROM `orders`;--> statement-breakpoint
DROP TABLE `orders`;--> statement-breakpoint
ALTER TABLE `__new_orders` RENAME TO `orders`;--> statement-breakpoint
CREATE UNIQUE INDEX `orders_order_no_unique` ON `orders` (`order_no`);--> statement-breakpoint
CREATE INDEX `orders_customer_idx` ON `orders` (`customer_id`);--> statement-breakpoint
CREATE INDEX `orders_status_idx` ON `orders` (`status`);--> statement-breakpoint
CREATE INDEX `orders_promised_date_idx` ON `orders` (`promised_date`);--> statement-breakpoint
CREATE INDEX `orders_sales_owner_idx` ON `orders` (`sales_owner_id`);--> statement-breakpoint
DROP TABLE `vendors`;--> statement-breakpoint
ALTER TABLE `users` ADD `designer_company` text(200);--> statement-breakpoint
ALTER TABLE `reviews` ADD `designer_note` text;--> statement-breakpoint
-- 权限点：删除设计公司相关权限；审核工程师不再能查看客户
DELETE FROM role_permissions WHERE permission_id IN (SELECT id FROM permissions WHERE code LIKE 'vendor:%');--> statement-breakpoint
DELETE FROM permissions WHERE code LIKE 'vendor:%';--> statement-breakpoint
DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM roles WHERE code = 'reviewer') AND permission_id IN (SELECT id FROM permissions WHERE code = 'customer:view');--> statement-breakpoint
-- 审核意见可见性：vendor 改名为 designer
UPDATE review_findings SET visibility = 'designer' WHERE visibility = 'vendor';--> statement-breakpoint
COMMIT;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
BEGIN;
