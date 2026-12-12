import type {Database} from '#modules/database/main'

import {openDatabase, schema} from '#modules/database/main'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'

import {createThemes} from './main'

const migrationsFolder = path.resolve(import.meta.dirname, '../../../drizzle')

let db: Database
let dir: string
let picked: string | null
let themes: ReturnType<typeof createThemes>
let changes: number

beforeEach(() => {
  db = openDatabase({file: ':memory:', migrationsFolder})
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-themes-'))
  picked = dir
  changes = 0
  themes = createThemes(
    db,
    {pickSaveFile: async name => picked && path.join(picked, name)},
    () => changes++
  )
})

afterEach(() => {
  fs.rmSync(dir, {recursive: true, force: true})
})

/** A row as an earlier app, or a hand-edited database, left it. */
function stored(json: string, createdAt: Date) {
  db.insert(schema.themes).values({json, createdAt}).run()
}

function darkOnly(name: string, background = '#101820') {
  return {
    version: 1 as const,
    name,
    dark: {background, foreground: '#e0e6ee', primary: '#4fa3ff'},
  }
}

function names() {
  return themes.list().map(entry => entry.theme.name)
}

describe('the list', () => {
  it('shows the built-in Themes, then the stored ones oldest first, leaving out a row that isn’t a Theme', () => {
    stored(JSON.stringify(darkOnly('Ocean')), new Date(2))
    stored('{"version": 1, "name": "Broken"}', new Date(1))
    stored(JSON.stringify(darkOnly('Forest')), new Date(1))

    expect(names()).toEqual(['Hearth', 'Forest', 'Ocean'])
  })
})

describe('the list, reading a stored row', () => {
  it('drops keys the Theme format doesn’t have', () => {
    stored(
      JSON.stringify({
        ...darkOnly('Ocean'),
        author: 'Someone',
        dark: {...darkOnly('Ocean').dark, glow: '#ffffff'},
      }),
      new Date()
    )

    expect(themes.list().at(-1)?.theme).toEqual(darkOnly('Ocean'))
  })
})

describe('importing', () => {
  it('replaces the user’s Theme of the same name, keeping its id', () => {
    const first = themes.import(darkOnly('Ocean'), new Date(1))
    const again = themes.import(darkOnly('OCEAN', '#000000'), new Date(2))

    expect(first.replaced).toBe(false)
    expect(again).toEqual({
      entry: {
        id: first.entry.id,
        builtIn: false,
        theme: darkOnly('OCEAN', '#000000'),
      },
      replaced: true,
    })
    expect(themes.list().slice(1)).toEqual([again.entry])
  })

  it('refuses a built-in Theme’s name', () => {
    expect(() => themes.import(darkOnly('hearth'), new Date())).toThrow(
      'Hearth is the name of a built-in theme. Give yours another name in the file, then import it again.'
    )
    expect(names()).toEqual(['Hearth'])
  })
})

describe('the chosen Theme', () => {
  it('is the Theme with that id, or Hearth once it’s gone', () => {
    const {entry} = themes.import(darkOnly('Ocean'), new Date())

    expect(themes.chosen(entry.id)).toEqual(darkOnly('Ocean'))

    themes.delete(entry.id)

    expect(themes.chosen(entry.id).name).toBe('Hearth')
  })

  it('tells main each time a Theme is added, replaced or deleted', () => {
    const {entry} = themes.import(darkOnly('Ocean'), new Date(1))
    themes.import(darkOnly('Ocean', '#000000'), new Date(2))
    themes.delete(entry.id)

    expect(changes).toBe(3)
  })
})

describe('exporting', () => {
  it('writes the Theme as its author wrote it, to a file named after it', async () => {
    const {entry} = themes.import(darkOnly('Sea/Sky'), new Date())

    expect(await themes.export(entry.id)).toEqual({saved: true})
    expect(
      JSON.parse(fs.readFileSync(path.join(dir, 'SeaSky.json'), 'utf8'))
    ).toEqual({
      version: 1,
      name: 'Sea/Sky',
      dark: {background: '#101820', foreground: '#e0e6ee', primary: '#4fa3ff'},
    })
  })

  it('saves nothing when the user cancels the pick', async () => {
    picked = null

    expect(await themes.export('hearth')).toEqual({saved: false})
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('answers null for a Theme the app doesn’t have', async () => {
    expect(await themes.export(crypto.randomUUID())).toBeNull()
    expect(fs.readdirSync(dir)).toEqual([])
  })
})
