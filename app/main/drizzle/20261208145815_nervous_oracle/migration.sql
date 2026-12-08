CREATE TABLE `tree_own_skills` (
	`id` text PRIMARY KEY,
	`tree_id` text NOT NULL,
	`path` text NOT NULL,
	`name` text NOT NULL,
	`namespace` text,
	`on` integer NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_tree_own_skills_tree_id_trees_id_fk` FOREIGN KEY (`tree_id`) REFERENCES `trees`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tree_own_skills_tree_path` ON `tree_own_skills` (`tree_id`,`path`);