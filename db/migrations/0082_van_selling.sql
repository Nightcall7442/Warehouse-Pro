CREATE TABLE `courier_debts` (
	`id` serial AUTO_INCREMENT NOT NULL,
	`tenant_id` bigint unsigned NOT NULL,
	`user_id` bigint unsigned NOT NULL,
	`type` enum('shortage','repayment') NOT NULL,
	`amount` decimal(15,2) NOT NULL,
	`settlement_id` bigint unsigned,
	`note` varchar(300),
	`created_by` bigint unsigned,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `courier_debts_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `van_settlements` (
	`id` serial AUTO_INCREMENT NOT NULL,
	`tenant_id` bigint unsigned NOT NULL,
	`van_id` bigint unsigned NOT NULL,
	`driver_id` bigint unsigned,
	`sales_count` int NOT NULL DEFAULT 0,
	`sales_total` decimal(15,2) NOT NULL DEFAULT '0.00',
	`cash_claimed` decimal(15,2) NOT NULL DEFAULT '0.00',
	`cash_received` decimal(15,2) NOT NULL DEFAULT '0.00',
	`goods_shortage` decimal(15,2) NOT NULL DEFAULT '0.00',
	`lines` json NOT NULL,
	`last_transfer_id` bigint unsigned NOT NULL DEFAULT 0,
	`last_order_id` bigint unsigned NOT NULL DEFAULT 0,
	`note` varchar(300),
	`created_by` bigint unsigned,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `van_settlements_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `settings` ADD `van_selling_enabled` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `warehouses` ADD `kind` enum('warehouse','van') DEFAULT 'warehouse' NOT NULL;--> statement-breakpoint
ALTER TABLE `warehouses` ADD `driver_id` bigint unsigned;--> statement-breakpoint
ALTER TABLE `warehouses` ADD `plate` varchar(20);--> statement-breakpoint
ALTER TABLE `courier_debts` ADD CONSTRAINT `courier_debts_tenant_id_tenants_id_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `courier_debts` ADD CONSTRAINT `courier_debts_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `courier_debts` ADD CONSTRAINT `courier_debts_settlement_id_van_settlements_id_fk` FOREIGN KEY (`settlement_id`) REFERENCES `van_settlements`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `courier_debts` ADD CONSTRAINT `courier_debts_created_by_users_id_fk` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `van_settlements` ADD CONSTRAINT `van_settlements_tenant_id_tenants_id_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `van_settlements` ADD CONSTRAINT `van_settlements_van_id_warehouses_id_fk` FOREIGN KEY (`van_id`) REFERENCES `warehouses`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `van_settlements` ADD CONSTRAINT `van_settlements_driver_id_users_id_fk` FOREIGN KEY (`driver_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `van_settlements` ADD CONSTRAINT `van_settlements_created_by_users_id_fk` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `idx_courier_debts_user_at` ON `courier_debts` (`tenant_id`,`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_van_settlements_tenant_at` ON `van_settlements` (`tenant_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_van_settlements_van_at` ON `van_settlements` (`van_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `warehouses` ADD CONSTRAINT `warehouses_driver_id_users_id_fk` FOREIGN KEY (`driver_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;