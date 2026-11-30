ALTER TABLE `replies` ADD `files_from` text;--> statement-breakpoint
ALTER TABLE `trees` ADD `linked_folder` text;--> statement-breakpoint
ALTER TABLE `working_copies` ADD `linked` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `working_copies` ADD `link_snapshot` text;