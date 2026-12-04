CREATE TABLE `mcp_servers` (
	`id` text PRIMARY KEY,
	`server_id` text NOT NULL,
	`name` text NOT NULL,
	`transport` text NOT NULL,
	`on_in_new_trees` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `tree_mcp_servers` (
	`id` text PRIMARY KEY,
	`tree_id` text NOT NULL,
	`server_id` text NOT NULL,
	CONSTRAINT `fk_tree_mcp_servers_tree_id_trees_id_fk` FOREIGN KEY (`tree_id`) REFERENCES `trees`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_tree_mcp_servers_server_id_mcp_servers_server_id_fk` FOREIGN KEY (`server_id`) REFERENCES `mcp_servers`(`server_id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mcp_servers_server_id` ON `mcp_servers` (`server_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `tree_mcp_servers_tree_server` ON `tree_mcp_servers` (`tree_id`,`server_id`);