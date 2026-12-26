import {nodeBundle} from '@uz/tooling/vite'
import path from 'node:path'
import {defineConfig} from 'vite'

import shell from './package.json' with {type: 'json'}

const devMainBundle = path.resolve(
  import.meta.dirname,
  '../app/main/dist/main.mjs'
)

const generation = Number(shell.version.split('.')[0])

export default defineConfig(({mode}) => {
  const packaged = mode === 'production' || mode === 'test'

  return nodeBundle({
    root: import.meta.dirname,
    entry: {index: 'src/index.ts'},
    format: 'cjs',
    mode: packaged ? 'production' : mode,
    define: {
      __UZ_DEV_MAIN_BUNDLE__: packaged ? 'null' : JSON.stringify(devMainBundle),
      __UZ_TEST_BUILD__: JSON.stringify(mode === 'test'),
      __UZ_SHELL_GENERATION__: JSON.stringify(generation),
    },
  })
})
