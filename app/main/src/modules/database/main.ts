import type {Migrating} from '@uz/contract/launch'
import type {NodeSQLiteDatabase} from 'drizzle-orm/node-sqlite'

import {readMigrationFiles} from 'drizzle-orm/migrator'
import {drizzle} from 'drizzle-orm/node-sqlite'
import {migrate} from 'drizzle-orm/node-sqlite/migrator'
import fs from 'node:fs'
import path from 'node:path'
import {DatabaseSync} from 'node:sqlite'

import * as tables from './schema'
import {keepSearchIndexInStep} from './search-index'
import * as searchTables from './search-schema'
import * as toolTables from './tools-schema'

export const schema = {...tables, ...toolTables, ...searchTables}

export type Database = NodeSQLiteDatabase & {$client: DatabaseSync}

/** What a read view allows: queries, no writes. */
export type ReadOnlyDatabase = Pick<Database, 'select' | 'all'>

const KEPT_BACKUPS = 3
const NUMBERED_BACKUP_NAME = /^unimatrix-(\d+)\.sqlite$/
const UUID_BACKUP_NAME = /^unimatrix-[\da-f-]{36}\.sqlite$/
const MIGRATIONS_TABLE = '__drizzle_migrations'

export function dataFolderOf(userData: string) {
  return path.join(userData, 'data')
}

export class DatabaseOpenError extends Error {
  override name = 'DatabaseOpenError'
}

interface OpenOptions {
  file: string
  migrationsFolder: string
  /**
   * Before migrating a file on disk, with the backup that puts it back as it
   * was: null when it held no data yet.
   */
  onMigrating?: (backup: string | null) => void
}

/** Null once `tell` has told the user why their data can't be opened. */
export function openAppData(
  userData: string,
  migrationsFolder: string,
  tell: (title: string, message: string) => void,
  onMigrating?: (migrating: Migrating) => void
): Database | null {
  const file = path.join(dataFolderOf(userData), 'unimatrix.sqlite')

  try {
    return openDatabase({
      file,
      migrationsFolder,
      onMigrating: backup => onMigrating?.({file, backup}),
    })
  } catch (error) {
    tell(
      'Unimatrix Zero can’t open your data',
      error instanceof DatabaseOpenError
        ? error.message
        : `Something unexpected went wrong while opening it (${String(error)}).`
    )

    return null
  }
}

export function openDatabase({
  file,
  migrationsFolder,
  onMigrating,
}: OpenOptions): Database {
  const onDisk = file !== ':memory:'

  if (onDisk) fs.mkdirSync(path.dirname(file), {recursive: true, mode: 0o700})

  const client = new DatabaseSync(file)
  client.exec('PRAGMA busy_timeout = 5000')

  const known = new Set(
    readMigrationFiles({migrationsFolder}).map(migration => migration.name)
  )

  const applied = appliedMigrations(client)

  if (applied.some(name => !known.has(name))) {
    client.close()
    throw new DatabaseOpenError(
      'Your data was saved by a newer version of Unimatrix Zero. Update the app to open it.'
    )
  }

  client.exec('PRAGMA journal_mode = WAL')
  const db = drizzle({client})

  if (known.size > applied.length) {
    const backup =
      onDisk && applied.length > 0 ? backUp(client, file) : undefined

    if (onDisk) onMigrating?.(backup ?? null)

    runGuarded(
      client,
      () => migrate(db, {migrationsFolder}),
      () => {
        client.close()

        if (onDisk) restore(file, backup)
      }
    )
  }

  keepSearchIndexInStep(client)
  client.exec('PRAGMA foreign_keys = ON')

  return db
}

/**
 * A second, read-only connection that sees the data as it stands now until
 * `close`, while the app keeps writing on its own (WAL). Needs `db` on disk.
 */
export function openReadView(db: Database) {
  const file = db.$client.location()

  if (file === null) throw new Error('An in-memory database has no read view.')

  const client = new DatabaseSync(file, {readOnly: true})

  try {
    client.exec('PRAGMA busy_timeout = 5000')
    client.exec('BEGIN')
    // A transaction fixes what it sees at its first read.
    client.prepare('SELECT 1 FROM sqlite_master LIMIT 1').get()
  } catch (error) {
    client.close()
    throw error
  }

  const view: ReadOnlyDatabase = drizzle({client})

  return {
    db: view,
    close: () => client.close(),
  }
}

function appliedMigrations(client: DatabaseSync): string[] {
  const table = client
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(MIGRATIONS_TABLE)

  if (!table) return []

  return client
    .prepare(`SELECT name FROM ${MIGRATIONS_TABLE}`)
    .all()
    .map(row => String(row.name))
}

/**
 * Drizzle wraps each migration in a transaction, where `PRAGMA foreign_keys` is
 * a no-op, so a table rebuild would cascade-delete child rows (ADR 0003).
 */
function runGuarded(
  client: DatabaseSync,
  run: () => void,
  rollBack: () => void
) {
  client.exec('PRAGMA foreign_keys = OFF')

  try {
    run()
    const violations = client.prepare('PRAGMA foreign_key_check').all()

    if (violations.length > 0) {
      throw new Error(`${violations.length} foreign-key violations`)
    }
  } catch (cause) {
    rollBack()
    throw new DatabaseOpenError(
      'Unimatrix Zero could not update your data, so it was left as it was. Try again, or install the previous version.',
      {cause}
    )
  }
}

function backupsFolder(file: string) {
  return path.join(path.dirname(file), 'backups')
}

function backUp(client: DatabaseSync, file: string): string {
  const folder = backupsFolder(file)
  fs.mkdirSync(folder, {recursive: true, mode: 0o700})

  const names = fs.readdirSync(folder)

  const numbered = names
    .flatMap(name => {
      const digits = NUMBERED_BACKUP_NAME.exec(name)?.[1]

      return digits === undefined ? [] : [{name, number: Number(digits)}]
    })
    .toSorted((a, b) => a.number - b.number)

  const next = (numbered.at(-1)?.number ?? 0) + 1
  const backup = path.join(folder, `unimatrix-${next}.sqlite`)
  client.prepare('VACUUM INTO ?').run(backup)

  // Versions before numbered backups named them by UUIDv7, so those are older.
  const oldestFirst = [
    ...names.filter(name => UUID_BACKUP_NAME.test(name)).toSorted(),
    ...numbered.map(({name}) => name),
  ]
    .map(name => path.join(folder, name))
    .concat(backup)

  for (const stale of oldestFirst.slice(0, -KEPT_BACKUPS)) fs.rmSync(stale)

  return backup
}

function restore(file: string, backup: string | undefined) {
  for (const suffix of ['', '-wal', '-shm'])
    fs.rmSync(file + suffix, {force: true})

  if (backup) fs.copyFileSync(backup, file)
}
