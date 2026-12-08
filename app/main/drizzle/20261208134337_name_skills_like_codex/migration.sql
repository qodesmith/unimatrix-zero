ALTER TABLE `plugins` ADD `skill_plugins` text DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE `plugins` DROP COLUMN `namespaced`;