CREATE TABLE `plugins` (
	`id` text PRIMARY KEY,
	`folder` text NOT NULL,
	`name` text NOT NULL,
	`namespaced` integer NOT NULL,
	`skill_names` text DEFAULT '[]' NOT NULL,
	`on_in_new_trees` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `skill_folders` (
	`id` text PRIMARY KEY,
	`folder` text NOT NULL,
	`on_in_new_trees` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `tree_plugin_skills` (
	`id` text PRIMARY KEY,
	`tree_id` text NOT NULL,
	`plugin_id` text NOT NULL,
	`name` text NOT NULL,
	CONSTRAINT `fk_tree_plugin_skills_tree_id_trees_id_fk` FOREIGN KEY (`tree_id`) REFERENCES `trees`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_tree_plugin_skills_plugin_id_plugins_id_fk` FOREIGN KEY (`plugin_id`) REFERENCES `plugins`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `tree_plugins` (
	`id` text PRIMARY KEY,
	`tree_id` text NOT NULL,
	`plugin_id` text NOT NULL,
	CONSTRAINT `fk_tree_plugins_tree_id_trees_id_fk` FOREIGN KEY (`tree_id`) REFERENCES `trees`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_tree_plugins_plugin_id_plugins_id_fk` FOREIGN KEY (`plugin_id`) REFERENCES `plugins`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `tree_skills` (
	`id` text PRIMARY KEY,
	`tree_id` text NOT NULL,
	`skill_folder_id` text NOT NULL,
	`name` text NOT NULL,
	CONSTRAINT `fk_tree_skills_tree_id_trees_id_fk` FOREIGN KEY (`tree_id`) REFERENCES `trees`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_tree_skills_skill_folder_id_skill_folders_id_fk` FOREIGN KEY (`skill_folder_id`) REFERENCES `skill_folders`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE `mcp_servers` ADD `plugin_id` text REFERENCES plugins(id) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE `mcp_servers` ADD `accepted_transport` text;--> statement-breakpoint
CREATE UNIQUE INDEX `mcp_servers_plugin_name` ON `mcp_servers` (`plugin_id`,`name`);--> statement-breakpoint
CREATE UNIQUE INDEX `plugins_folder` ON `plugins` (`folder`);--> statement-breakpoint
CREATE UNIQUE INDEX `skill_folders_folder` ON `skill_folders` (`folder`);--> statement-breakpoint
CREATE UNIQUE INDEX `tree_plugin_skills_tree_plugin_name` ON `tree_plugin_skills` (`tree_id`,`plugin_id`,`name`);--> statement-breakpoint
CREATE UNIQUE INDEX `tree_plugins_tree_plugin` ON `tree_plugins` (`tree_id`,`plugin_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `tree_skills_tree_folder_name` ON `tree_skills` (`tree_id`,`skill_folder_id`,`name`);