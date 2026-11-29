CREATE TABLE `working_copies` (
	`id` text PRIMARY KEY,
	`tree_id` text NOT NULL,
	`folder` text NOT NULL,
	`head_reply_id` text,
	`missing_files` text DEFAULT '[]' NOT NULL,
	`setup_failure` text,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_working_copies_tree_id_trees_id_fk` FOREIGN KEY (`tree_id`) REFERENCES `trees`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE `replies` ADD `working_copy_id` text;--> statement-breakpoint
ALTER TABLE `trees` ADD `setup_command` text;--> statement-breakpoint
INSERT INTO `working_copies` (`id`, `tree_id`, `folder`, `head_reply_id`, `missing_files`, `created_at`)
SELECT `trees`.`id`, `trees`.`id`, 'trees/' || `trees`.`id`,
  (SELECT `replies`.`id` FROM `replies` WHERE `replies`.`tree_id` = `trees`.`id` ORDER BY `replies`.`created_at` DESC, `replies`.`id` DESC LIMIT 1),
  '[]', `trees`.`created_at`
FROM `trees` WHERE EXISTS (SELECT 1 FROM `replies` WHERE `replies`.`tree_id` = `trees`.`id`);--> statement-breakpoint
UPDATE `replies` SET `working_copy_id` = `tree_id`;
