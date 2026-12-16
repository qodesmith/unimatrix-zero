import {integer, sqliteTable, text, uniqueIndex} from 'drizzle-orm/sqlite-core'

import {createdAt, id} from './columns'

export const providers = sqliteTable(
  'providers',
  {
    id: id(),
    provider: text('provider', {enum: ['claude', 'chatgpt']}).notNull(),
    email: text('email').notNull(),
    plan: text('plan').notNull(),
    connectedAt: integer('connected_at', {mode: 'timestamp_ms'}).notNull(),
    /** Set when the sign-in ends; cleared by signing in again. */
    signedOutAt: integer('signed_out_at', {mode: 'timestamp_ms'}),
    /** Set with `signedOutAt`: a Reply found it expired, or the user signed out. */
    signedOutBy: text('signed_out_by', {enum: ['expiry', 'user']}),
    models: text('models', {mode: 'json'}).notNull().default([]),
    /** Null until the signed-in account's usage is first read. */
    usage: text('usage', {mode: 'json'}),
  },
  table => [uniqueIndex('providers_provider').on(table.provider)]
)

export const settings = sqliteTable(
  'settings',
  {
    id: id(),
    key: text('key').notNull(),
    value: text('value', {mode: 'json'}).notNull(),
  },
  table => [uniqueIndex('settings_key').on(table.key)]
)

export const layout = sqliteTable(
  'layout',
  {
    id: id(),
    key: text('key').notNull(),
    value: text('value', {mode: 'json'}).notNull(),
  },
  table => [uniqueIndex('layout_key').on(table.key)]
)

export const themes = sqliteTable('themes', {
  id: id(),
  json: text('json').notNull(),
  createdAt: createdAt(),
})
