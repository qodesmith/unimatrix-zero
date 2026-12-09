CREATE VIRTUAL TABLE `search_fts` USING fts5(body, names, content='search_docs', content_rowid='rowid', tokenize='unicode61 remove_diacritics 2');
--> statement-breakpoint
INSERT INTO `search_docs` (`tree_id`, `kind`, `body`)
SELECT `id`, 'title', `title` FROM `trees` WHERE `title` IS NOT NULL;
--> statement-breakpoint
INSERT INTO `search_docs` (`tree_id`, `kind`, `prompt_id`, `body`, `names`)
SELECT `prompts`.`tree_id`, 'prompt', `prompts`.`id`, `prompts`.`text`, coalesce((
  SELECT group_concat(`name`, char(10)) FROM (
    SELECT `attachments`.`name` FROM `prompt_attachments`
    JOIN `attachments` ON `attachments`.`id` = `prompt_attachments`.`attachment_id`
    WHERE `prompt_attachments`.`prompt_id` = `prompts`.`id`
    ORDER BY `prompt_attachments`.`position`
  )
), '')
FROM `prompts`;
--> statement-breakpoint
INSERT INTO `search_docs` (`tree_id`, `kind`, `reply_id`, `body`)
SELECT `replies`.`tree_id`, 'reply', `replies`.`id`, coalesce((
  SELECT group_concat(json_extract(`part`.`value`, '$.text'), char(10) || char(10))
  FROM json_each(`replies`.`content`) AS `part`
  WHERE json_extract(`part`.`value`, '$.type') = 'text'
), '')
FROM `replies` WHERE `replies`.`status` IN ('complete', 'stopped', 'interrupted');
--> statement-breakpoint
INSERT INTO `search_fts` (`search_fts`) VALUES ('rebuild');
