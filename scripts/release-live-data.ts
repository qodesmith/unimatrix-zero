/**
 * The live tests' own data folder. The Provider sign-ins stay in place, since
 * Claude's Keychain item is named after their path; only the database is reset.
 */
import fs from 'node:fs'
import path from 'node:path'
import {DatabaseSync} from 'node:sqlite'

const SAVED = 'signed-in.sqlite'

function databaseFolder(userData: string) {
  return path.join(userData, 'data')
}

function databaseFile(userData: string) {
  return path.join(databaseFolder(userData), 'unimatrix.sqlite')
}

function migrationsAppliedTo(file: string) {
  const database = new DatabaseSync(file, {readOnly: true})

  try {
    return database
      .prepare('SELECT name FROM __drizzle_migrations')
      .all()
      .map(row => String(row.name))
  } finally {
    database.close()
  }
}

/** A bundle refuses a database holding a migration it lacks. */
export function resetDatabase(userData: string, bundleMigrations: string[]) {
  const saved = path.join(userData, SAVED)
  const folder = databaseFolder(userData)

  fs.rmSync(folder, {recursive: true, force: true})

  if (!fs.existsSync(saved)) return 'empty'

  const known = new Set(bundleMigrations)

  if (migrationsAppliedTo(saved).some(name => !known.has(name))) return 'newer'

  fs.mkdirSync(folder, {recursive: true, mode: 0o700})
  fs.copyFileSync(saved, databaseFile(userData))

  return 'saved'
}

/** Safe while the app is open: `VACUUM INTO` also reads what's in the WAL. */
export function saveDatabase(userData: string) {
  const saved = path.join(userData, SAVED)
  const incoming = `${saved}.incoming`
  const database = new DatabaseSync(databaseFile(userData))

  fs.rmSync(incoming, {force: true})

  try {
    database.exec('PRAGMA busy_timeout = 5000')
    database.prepare('VACUUM INTO ?').run(incoming)
  } finally {
    database.close()
  }

  fs.renameSync(incoming, saved)
}
