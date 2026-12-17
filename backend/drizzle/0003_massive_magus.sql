ALTER TABLE `orders` ADD `designer_id` integer REFERENCES users(id);--> statement-breakpoint
CREATE INDEX `orders_designer_idx` ON `orders` (`designer_id`);