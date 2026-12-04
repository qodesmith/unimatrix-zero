CREATE TABLE `mcp_servers` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`transport` text NOT NULL,
	`on_in_new_trees` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `tree_mcp_servers` (
	`tree_id` text NOT NULL,
	`server_id` text NOT NULL,
	CONSTRAINT `tree_mcp_servers_pk` PRIMARY KEY(`tree_id`, `server_id`),
	CONSTRAINT `fk_tree_mcp_servers_tree_id_trees_id_fk` FOREIGN KEY (`tree_id`) REFERENCES `trees`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_tree_mcp_servers_server_id_mcp_servers_id_fk` FOREIGN KEY (`server_id`) REFERENCES `mcp_servers`(`id`) ON DELETE CASCADE
);
