ALTER TABLE `replies` ADD `subagents` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `trees` ADD `subagents` integer DEFAULT true NOT NULL;