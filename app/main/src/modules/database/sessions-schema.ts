import {
  blob,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

import {id} from './columns'

function sessionKey() {
  return {
    provider: text('provider', {enum: ['claude', 'chatgpt']}).notNull(),
    projectKey: text('project_key').notNull(),
    sessionId: text('session_id').notNull(),
  }
}

/** Each entry as the vendor program wrote it, never parsed or edited (ADR 0004). */
export const sessionEntries = sqliteTable(
  'session_entries',
  {
    id: id(),
    ...sessionKey(),
    subpath: text('subpath').notNull(),
    position: integer('position').notNull(),
    uuid: text('uuid'),
    entry: blob('entry', {mode: 'buffer'}).notNull(),
  },
  table => [
    uniqueIndex('session_entries_position').on(
      table.provider,
      table.projectKey,
      table.sessionId,
      table.subpath,
      table.position
    ),
    uniqueIndex('session_entries_uuid').on(
      table.provider,
      table.projectKey,
      table.sessionId,
      table.subpath,
      table.uuid
    ),
  ]
)

export const sessionFiles = sqliteTable(
  'session_files',
  {
    id: id(),
    ...sessionKey(),
    path: text('path').notNull(),
    data: blob('data', {mode: 'buffer'}).notNull(),
  },
  table => [
    uniqueIndex('session_files_path').on(
      table.provider,
      table.projectKey,
      table.sessionId,
      table.path
    ),
  ]
)
