CREATE TABLE `collections` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `trees` ADD `collection_id` text REFERENCES collections(id) ON DELETE SET NULL;