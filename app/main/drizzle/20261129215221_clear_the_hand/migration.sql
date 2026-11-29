ALTER TABLE `working_copies` ADD `missing_unknown` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `working_copies` ADD `older_snapshot` integer DEFAULT false NOT NULL;