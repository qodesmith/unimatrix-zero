import {sql} from 'drizzle-orm'
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

import {prompts, replies, trees} from './schema'

/**
 * What search reads: a Tree's title, a Prompt with its attachments' names, or
 * a finished Reply's visible text. The `search_fts` index follows it through
 * triggers (`search-index.ts`). `rowid` is that index's key and never leaves
 * the database, so it is an integer where every other id is a UUIDv7.
 */
export const searchDocs = sqliteTable(
  'search_docs',
  {
    rowid: integer('rowid').primaryKey(),
    treeId: text('tree_id')
      .notNull()
      .references(() => trees.id, {onDelete: 'cascade'}),
    kind: text('kind', {enum: ['title', 'prompt', 'reply']}).notNull(),
    promptId: text('prompt_id').references(() => prompts.id, {
      onDelete: 'cascade',
    }),
    replyId: text('reply_id').references(() => replies.id, {
      onDelete: 'cascade',
    }),
    body: text('body').notNull(),
    names: text('names').notNull().default(''),
  },
  table => [
    index('search_docs_tree_id').on(table.treeId),
    uniqueIndex('search_docs_prompt_id').on(table.promptId),
    uniqueIndex('search_docs_reply_id').on(table.replyId),
    uniqueIndex('search_docs_title')
      .on(table.treeId)
      .where(sql`${table.kind} = 'title'`),
  ]
)
