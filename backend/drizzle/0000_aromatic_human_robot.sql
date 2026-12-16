CREATE TABLE `permissions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text(50) NOT NULL,
	`name` text(50) NOT NULL,
	`module` text(20) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `permissions_code_unique` ON `permissions` (`code`);--> statement-breakpoint
CREATE TABLE `role_permissions` (
	`role_id` integer NOT NULL,
	`permission_id` integer NOT NULL,
	PRIMARY KEY(`role_id`, `permission_id`),
	FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`permission_id`) REFERENCES `permissions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `roles` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text(20) NOT NULL,
	`name` text(50) NOT NULL,
	`description` text,
	`is_system` integer DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `roles_code_unique` ON `roles` (`code`);--> statement-breakpoint
CREATE TABLE `user_roles` (
	`user_id` integer NOT NULL,
	`role_id` integer NOT NULL,
	PRIMARY KEY(`user_id`, `role_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`username` text(50) NOT NULL,
	`password_hash` text NOT NULL,
	`real_name` text(50) NOT NULL,
	`phone` text(20),
	`email` text(100),
	`status` text DEFAULT 'active' NOT NULL,
	`must_change_password` integer DEFAULT false NOT NULL,
	`last_login_at` integer,
	`is_deleted` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_username_unique` ON `users` (`username`);--> statement-breakpoint
CREATE INDEX `users_status_idx` ON `users` (`status`);--> statement-breakpoint
CREATE TABLE `contacts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`customer_id` integer NOT NULL,
	`name` text(50) NOT NULL,
	`title` text(50),
	`phone` text(20),
	`email` text(100),
	`wechat` text(50),
	`is_primary` integer DEFAULT false NOT NULL,
	`remark` text,
	`is_deleted` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `contacts_customer_idx` ON `contacts` (`customer_id`);--> statement-breakpoint
CREATE TABLE `customer_followups` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`customer_id` integer NOT NULL,
	`contact_id` integer,
	`content` text NOT NULL,
	`followed_at` integer NOT NULL,
	`created_by` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `customer_followups_customer_idx` ON `customer_followups` (`customer_id`);--> statement-breakpoint
CREATE TABLE `customers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text(20) NOT NULL,
	`name` text(200) NOT NULL,
	`short_name` text(50),
	`industry` text(50),
	`level` text,
	`sales_owner_id` integer NOT NULL,
	`settlement_terms` text(100),
	`nda_flag` integer DEFAULT false NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`remark` text,
	`created_by` integer,
	`is_deleted` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`sales_owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `customers_code_unique` ON `customers` (`code`);--> statement-breakpoint
CREATE INDEX `customers_sales_owner_idx` ON `customers` (`sales_owner_id`);--> statement-breakpoint
CREATE INDEX `customers_name_idx` ON `customers` (`name`);--> statement-breakpoint
CREATE TABLE `vendors` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text(20) NOT NULL,
	`name` text(200) NOT NULL,
	`contact_name` text(50),
	`contact_phone` text(20),
	`contact_email` text(100),
	`capabilities` text,
	`status` text DEFAULT 'active' NOT NULL,
	`remark` text,
	`is_deleted` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `vendors_code_unique` ON `vendors` (`code`);--> statement-breakpoint
CREATE TABLE `orders` (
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
	`vendor_id` integer,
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
	FOREIGN KEY (`vendor_id`) REFERENCES `vendors`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `orders_order_no_unique` ON `orders` (`order_no`);--> statement-breakpoint
CREATE INDEX `orders_customer_idx` ON `orders` (`customer_id`);--> statement-breakpoint
CREATE INDEX `orders_status_idx` ON `orders` (`status`);--> statement-breakpoint
CREATE INDEX `orders_promised_date_idx` ON `orders` (`promised_date`);--> statement-breakpoint
CREATE INDEX `orders_sales_owner_idx` ON `orders` (`sales_owner_id`);--> statement-breakpoint
CREATE INDEX `orders_vendor_idx` ON `orders` (`vendor_id`);--> statement-breakpoint
CREATE TABLE `order_stages` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`order_id` integer NOT NULL,
	`template_id` integer NOT NULL,
	`seq` integer NOT NULL,
	`name` text(50) NOT NULL,
	`status` text DEFAULT 'not_started' NOT NULL,
	`round` integer DEFAULT 0 NOT NULL,
	`customer_confirm_mode` text NOT NULL,
	`planned_date` text,
	`reviewer_id` integer,
	`started_at` integer,
	`last_submitted_at` integer,
	`internal_reviewed_at` integer,
	`customer_confirmed_at` integer,
	`completed_at` integer,
	`has_open_issues` integer DEFAULT false NOT NULL,
	`issue_note` text,
	`skip_reason` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`template_id`) REFERENCES `stage_templates`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reviewer_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `order_stages_order_seq_uniq` ON `order_stages` (`order_id`,`seq`);--> statement-breakpoint
CREATE INDEX `order_stages_status_idx` ON `order_stages` (`status`);--> statement-breakpoint
CREATE TABLE `review_findings` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`order_stage_id` integer NOT NULL,
	`submission_id` integer,
	`review_id` integer,
	`severity` text NOT NULL,
	`content` text NOT NULL,
	`visibility` text DEFAULT 'internal' NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`resolution_note` text,
	`created_by` integer NOT NULL,
	`resolved_by` integer,
	`resolved_at` integer,
	`closed_by` integer,
	`closed_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`order_stage_id`) REFERENCES `order_stages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`submission_id`) REFERENCES `stage_submissions`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`review_id`) REFERENCES `reviews`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`resolved_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`closed_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `review_findings_stage_idx` ON `review_findings` (`order_stage_id`);--> statement-breakpoint
CREATE INDEX `review_findings_status_idx` ON `review_findings` (`status`);--> statement-breakpoint
CREATE TABLE `reviews` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`order_stage_id` integer NOT NULL,
	`submission_id` integer NOT NULL,
	`review_type` text NOT NULL,
	`decision` text NOT NULL,
	`reviewer_user_id` integer,
	`reviewer_name` text(50) NOT NULL,
	`channel` text,
	`reason_category` text,
	`comment` text,
	`evidence_file_id` integer,
	`reviewed_at` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`order_stage_id`) REFERENCES `order_stages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`submission_id`) REFERENCES `stage_submissions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`reviewer_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `reviews_stage_idx` ON `reviews` (`order_stage_id`);--> statement-breakpoint
CREATE INDEX `reviews_submission_idx` ON `reviews` (`submission_id`);--> statement-breakpoint
CREATE TABLE `stage_histories` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`order_id` integer NOT NULL,
	`order_stage_id` integer,
	`from_status` text(20),
	`to_status` text(20) NOT NULL,
	`action` text(30) NOT NULL,
	`operator_id` integer NOT NULL,
	`remark` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`order_stage_id`) REFERENCES `order_stages`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`operator_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `stage_histories_order_idx` ON `stage_histories` (`order_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `stage_submissions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`order_stage_id` integer NOT NULL,
	`round` integer NOT NULL,
	`submitted_by` integer NOT NULL,
	`submit_note` text,
	`missing_note` text,
	`submitted_at` integer NOT NULL,
	FOREIGN KEY (`order_stage_id`) REFERENCES `order_stages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`submitted_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `stage_submissions_stage_round_uniq` ON `stage_submissions` (`order_stage_id`,`round`);--> statement-breakpoint
CREATE TABLE `stage_templates` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text(30) NOT NULL,
	`seq` integer NOT NULL,
	`name` text(50) NOT NULL,
	`description` text,
	`submit_role` text NOT NULL,
	`customer_confirm_mode` text NOT NULL,
	`default_days` integer NOT NULL,
	`deliverables_json` text NOT NULL,
	`checklist_json` text NOT NULL,
	`is_active` integer DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `stage_templates_code_unique` ON `stage_templates` (`code`);--> statement-breakpoint
CREATE TABLE `files` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`order_id` integer NOT NULL,
	`order_stage_id` integer,
	`submission_id` integer,
	`finding_id` integer,
	`review_id` integer,
	`category` text NOT NULL,
	`original_name` text(255) NOT NULL,
	`relative_path` text(500),
	`file_ext` text(20),
	`file_size` integer NOT NULL,
	`sha256` text(64) NOT NULL,
	`storage_key` text(500) NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`is_latest` integer DEFAULT true NOT NULL,
	`uploaded_by` integer NOT NULL,
	`uploaded_at` integer NOT NULL,
	`is_deleted` integer DEFAULT false NOT NULL,
	`deleted_by` integer,
	`deleted_at` integer,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`order_stage_id`) REFERENCES `order_stages`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`submission_id`) REFERENCES `stage_submissions`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`finding_id`) REFERENCES `review_findings`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`uploaded_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`deleted_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `files_order_sha_idx` ON `files` (`order_id`,`sha256`);--> statement-breakpoint
CREATE INDEX `files_version_key_idx` ON `files` (`order_id`,`order_stage_id`,`category`,`original_name`);--> statement-breakpoint
CREATE INDEX `files_submission_idx` ON `files` (`submission_id`);--> statement-breakpoint
CREATE TABLE `audit_logs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`actor_id` integer,
	`actor_name` text(50),
	`action` text(50) NOT NULL,
	`entity_type` text(30) NOT NULL,
	`entity_id` integer,
	`before_json` text,
	`after_json` text,
	`ip` text(45),
	`user_agent` text(300),
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `audit_logs_entity_idx` ON `audit_logs` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE INDEX `audit_logs_actor_idx` ON `audit_logs` (`actor_id`);--> statement-breakpoint
CREATE INDEX `audit_logs_created_idx` ON `audit_logs` (`created_at`);--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`type` text(30) NOT NULL,
	`title` text(200) NOT NULL,
	`content` text,
	`link_url` text(300),
	`is_read` integer DEFAULT false NOT NULL,
	`read_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `notifications_user_read_idx` ON `notifications` (`user_id`,`is_read`);--> statement-breakpoint
CREATE TABLE `sequences` (
	`seq_key` text PRIMARY KEY NOT NULL,
	`current_value` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sys_configs` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`description` text(200),
	`updated_by` integer,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
