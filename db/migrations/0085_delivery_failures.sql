CREATE TABLE `delivery_failures` (
	`id` serial AUTO_INCREMENT NOT NULL,
	`tenant_id` bigint unsigned NOT NULL,
	`order_id` bigint unsigned NOT NULL,
	`courier_id` bigint unsigned NOT NULL,
	`reason` varchar(500),
	`failed_at` timestamp NOT NULL DEFAULT (now()),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `delivery_failures_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `delivery_failures` ADD CONSTRAINT `delivery_failures_tenant_id_tenants_id_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `delivery_failures` ADD CONSTRAINT `delivery_failures_order_id_orders_id_fk` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `delivery_failures` ADD CONSTRAINT `delivery_failures_courier_id_users_id_fk` FOREIGN KEY (`courier_id`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `idx_delivery_failures_courier` ON `delivery_failures` (`tenant_id`,`courier_id`,`failed_at`);--> statement-breakpoint
CREATE INDEX `idx_delivery_failures_order` ON `delivery_failures` (`order_id`);