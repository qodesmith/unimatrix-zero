ALTER TABLE `trees` ADD `sync_folder` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `working_copies` ADD `hand_edits` text;