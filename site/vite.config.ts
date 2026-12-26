import type {ThemeSet} from '@uz/contract/theme'
import type {Plugin} from 'vite'

import {hearth} from '@uz/contract/theme'
import path from 'node:path'
import {defineConfig} from 'vite'

function variables(set: ThemeSet) {
  return Object.entries(set)
    .map(([token, value]) => `--${token}:${value};`)
    .join('')
}

function hearthColors(): Plugin {
  return {
    name: 'uz:hearth-colors',
    transformIndexHtml: () => [
      {
        tag: 'style',
        injectTo: 'head',
        children: `:root{${variables(hearth.light)}}@media (prefers-color-scheme:dark){:root{${variables(hearth.dark)}}}`,
      },
    ],
  }
}

export default defineConfig({
  root: import.meta.dirname,
  // Without it, a missing manifest.json answers with a page and a 200.
  appType: 'mpa',
  plugins: [hearthColors()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // The app takes a Theme only as a .json file.
    assetsInlineLimit: 0,
    rolldownOptions: {
      input: {
        download: path.join(import.meta.dirname, 'index.html'),
        themes: path.join(import.meta.dirname, 'themes/index.html'),
      },
    },
  },
})
