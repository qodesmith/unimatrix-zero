CREATE TABLE `search_docs` (
	`rowid` integer PRIMARY KEY,
	`tree_id` text NOT NULL,
	`kind` text NOT NULL,
	`prompt_id` text,
	`reply_id` text,
	`body` text NOT NULL,
	`names` text DEFAULT '' NOT NULL,
	CONSTRAINT `fk_search_docs_tree_id_trees_id_fk` FOREIGN KEY (`tree_id`) REFERENCES `trees`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_search_docs_prompt_id_prompts_id_fk` FOREIGN KEY (`prompt_id`) REFERENCES `prompts`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_search_docs_reply_id_replies_id_fk` FOREIGN KEY (`reply_id`) REFERENCES `replies`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `search_docs_tree_id` ON `search_docs` (`tree_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `search_docs_prompt_id` ON `search_docs` (`prompt_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `search_docs_reply_id` ON `search_docs` (`reply_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `search_docs_title` ON `search_docs` (`tree_id`) WHERE "search_docs"."kind" = 'title';