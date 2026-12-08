ALTER TABLE `plugins` ADD `skill_namespaces` text DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE `plugins` DROP COLUMN `namespaced`;