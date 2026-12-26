import type {Plugin} from 'vite'

import babel from '@rolldown/plugin-babel'
import tailwindcss from '@tailwindcss/vite'
import {chromeTarget, KEEP_NAMES} from '@uz/tooling/vite'
import react, {reactCompilerPreset} from '@vitejs/plugin-react'
import {playwright} from '@vitest/browser-playwright'
import {readdirSync, readFileSync} from 'node:fs'
import path from 'node:path'
import {defineConfig} from 'vite'

const HANG_MS = 60_000

const cn = path.join(import.meta.dirname, 'node_modules/cn')

const pdfjs = path.join(import.meta.dirname, 'node_modules/pdfjs-dist')

const PDFJS_FOLDERS = ['cmaps', 'iccs', 'standard_fonts', 'wasm']

const PDFJS_PREFIX = '/pdfjs'

function pdfjsFiles(folder: string) {
  return readdirSync(path.join(pdfjs, folder)).filter(
    file => !file.endsWith('.wasm')
  )
}

function pdfjsAssets(): Plugin {
  return {
    name: 'uz-pdfjs-assets',
    configureServer(server) {
      server.middlewares.use(PDFJS_PREFIX, (request, response, next) => {
        const [folder = '', file = '', ...rest] = (request.url ?? '')
          .replaceAll(/^\/|\?.*$/g, '')
          .split('/')

        const known =
          rest.length === 0 &&
          PDFJS_FOLDERS.includes(folder) &&
          pdfjsFiles(folder).includes(file)

        if (known) response.end(readFileSync(path.join(pdfjs, folder, file)))
        else next()
      })
    },
    generateBundle() {
      for (const folder of PDFJS_FOLDERS)
        for (const file of pdfjsFiles(folder))
          this.emitFile({
            type: 'asset',
            fileName: `pdfjs/${folder}/${file}`,
            source: readFileSync(path.join(pdfjs, folder, file)),
          })
    },
  }
}

export default defineConfig({
  root: import.meta.dirname,
  plugins: [
    react(),
    babel({presets: [reactCompilerPreset()]}),
    tailwindcss(),
    pdfjsAssets(),
  ],
  resolve: {alias: {clsx: cn, 'tailwind-merge': cn}},
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: chromeTarget,
    sourcemap: true,
    chunkSizeWarningLimit: 2600,
    ...KEEP_NAMES,
  },
  test: {
    name: 'renderer',
    include: ['src/**/*.test.tsx', 'src/**/*.browser.test.ts'],
    setupFiles: ['./src/test-setup.ts'],
    testTimeout: HANG_MS,
    hookTimeout: HANG_MS,
    expect: {poll: {timeout: HANG_MS / 2}},
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      viewport: {width: 1280, height: 800},
      instances: [{browser: 'chromium'}],
    },
  },
})
