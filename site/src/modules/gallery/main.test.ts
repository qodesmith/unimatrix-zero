import {parseThemeFile} from '@uz/contract/theme'
import fs from 'node:fs'
import path from 'node:path'
import {bundledThemes} from 'shiki'
import {expect, it} from 'vitest'

const FOLDER = path.join(import.meta.dirname, 'themes')

const SHOWN = {
  card: expect.any(String),
  border: expect.any(String),
  prompt: expect.any(String),
  'prompt-foreground': expect.any(String),
  'thread-highlight': expect.any(String),
}

it.each(fs.readdirSync(FOLDER))(
  'the app takes %s, and it gives every color the gallery shows',
  file => {
    const text = fs.readFileSync(path.join(FOLDER, file), 'utf8')

    expect(
      parseThemeFile(text, {
        isShikiTheme: name => Object.hasOwn(bundledThemes, name),
      })
    ).toMatchObject({ok: true, value: {light: SHOWN, dark: SHOWN}})
  }
)
