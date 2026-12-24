import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'

import {resetDatabase, saveDatabase} from './release-live-data.ts'

let userData = ''

beforeEach(() => {
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-live-data-'))
})

afterEach(() => {
  fs.rmSync(userData, {recursive: true, force: true})
})

function openDatabase() {
  const folder = path.join(userData, 'data')
  fs.mkdirSync(folder, {recursive: true})

  return new DatabaseSync(path.join(folder, 'unimatrix.sqlite'))
}

/** Left open in WAL mode, as the app has it when the script saves. */
function signIn(migration: string) {
  const database = openDatabase()
  database.exec('PRAGMA journal_mode = WAL')
  database.exec('CREATE TABLE __drizzle_migrations (name TEXT)')
  database.exec('CREATE TABLE providers (provider TEXT)')
  database.prepare('INSERT INTO __drizzle_migrations VALUES (?)').run(migration)
  database.exec("INSERT INTO providers VALUES ('claude')")

  return database
}

function providersNow() {
  const database = openDatabase()

  const rows = database
    .prepare('SELECT provider FROM providers')
    .all()
    .map(row => row.provider)

  database.close()

  return rows
}

describe('resetDatabase', () => {
  it('puts back the sign-ins saved from an open app, whatever a stopped run left', () => {
    const database = signIn('one')
    saveDatabase(userData)
    database.exec('DELETE FROM providers')
    database.exec("INSERT INTO __drizzle_migrations VALUES ('two')")
    database.close()

    expect(resetDatabase(userData, ['one'])).toBe('saved')
    expect(providersNow()).toEqual(['claude'])
  })

  it('starts empty when the bundle lacks a migration the saved sign-ins have', () => {
    signIn('two').close()
    saveDatabase(userData)

    expect(resetDatabase(userData, ['one'])).toBe('newer')
    expect(fs.existsSync(path.join(userData, 'data'))).toBe(false)
  })

  it('starts empty on the first run, before any sign-ins are saved', () => {
    signIn('one').close()

    expect(resetDatabase(userData, ['one'])).toBe('empty')
    expect(fs.existsSync(path.join(userData, 'data'))).toBe(false)
  })
})
