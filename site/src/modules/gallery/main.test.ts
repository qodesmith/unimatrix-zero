import {parseThemeFile} from '@uz/contract/theme'
import fs from 'node:fs'
import path from 'node:path'
import {bundledThemes} from 'shiki'
import {expect, it} from 'vitest'

const FOLDER = path.join(import.meta.dirname, 'themes')

it.each(fs.readdirSync(FOLDER))('the app takes %s', file => {
  const text = fs.readFileSync(path.join(FOLDER, file), 'utf8')

  expect(
    parseThemeFile(text, {
      isShikiTheme: name => Object.hasOwn(bundledThemes, name),
    })
  ).toMatchObject({ok: true})
})
