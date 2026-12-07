import {integer, text} from 'drizzle-orm/sqlite-core'
import {randomUUIDv7} from 'node:crypto'

export function id() {
  return text('id')
    .primaryKey()
    .$defaultFn(() => randomUUIDv7())
}

export function createdAt() {
  return integer('created_at', {mode: 'timestamp_ms'})
    .notNull()
    .$defaultFn(() => new Date())
}
