CREATE TABLE `order_change_stages` (
	`change_id` integer NOT NULL,
	`order_stage_id` integer NOT NULL,
	PRIMARY KEY(`change_id`, `order_stage_id`),
	FOREIGN KEY (`change_id`) REFERENCES `order_changes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`order_stage_id`) REFERENCES `order_stages`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `order_changes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`order_id` integer NOT NULL,
	`seq` integer NOT NULL,
	`type` text NOT NULL,
	`description` text NOT NULL,
	`previous_promised_date` text,
	`new_promised_date` text,
	`created_by` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `order_changes_order_seq_uniq` ON `order_changes` (`order_id`,`seq`);--> statement-breakpoint
ALTER TABLE `orders` ADD `related_order_id` integer REFERENCES orders(id);--> statement-breakpoint
ALTER TABLE `files` ADD `change_id` integer REFERENCES order_changes(id);