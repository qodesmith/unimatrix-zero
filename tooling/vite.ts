import type {Plugin, UserConfig} from 'vite'

import {builtinModules} from 'node:module'
import path from 'node:path'

import runtime from '../electron-runtime.json' with {type: 'json'}

const nodeBuiltins = [
  ...builtinModules,
  ...builtinModules.map(name => `node:${name}`),
]

function major(version: string) {
  return version.split('.')[0]
}

export const chromeTarget = `chrome${major(runtime.chrome)}`

interface NodeBundleOptions {
  root: string
  entry: Record<string, string>
  format: 'es' | 'cjs'
  mode: string
  define?: Record<string, string>
  plugins?: Plugin[]
  oneFile?: boolean
}

export function nodeBundle({
  root,
  entry,
  format,
  mode,
  define = {},
  plugins = [],
  oneFile = false,
}: NodeBundleOptions): UserConfig {
  const ext = format === 'es' ? 'mjs' : 'cjs'

  return {
    root,
    mode,
    plugins,
    define: {
      'process.env.NODE_ENV': JSON.stringify(
        mode === 'production' ? 'production' : 'development'
      ),
      ...define,
    },
    resolve: {
      mainFields: ['module', 'jsnext:main', 'jsnext'],
      conditions: ['node', 'module', 'development|production'],
    },
    build: {
      outDir: path.join(root, 'dist'),
      emptyOutDir: true,
      target: `node${major(runtime.node)}`,
      minify: false,
      sourcemap: true,
      copyPublicDir: false,
      lib: {
        entry,
        formats: [format],
        fileName: (_format, name) => `${name}.${ext}`,
      },
      rolldownOptions: {
        external: ['electron', 'original-fs', ...nodeBuiltins],
        output: {
          chunkFileNames: `[name]-[hash].${ext}`,
          ...(!oneFile && {
            preserveModules: true,
            preserveModulesRoot: path.join(root, 'src'),
            entryFileNames: `[name].${ext}`,
          }),
          ...(format === 'es' && {
            banner:
              "import {createRequire as uzCreateRequire} from 'node:module'; const require = uzCreateRequire(import.meta.url);",
          }),
        },
      },
    },
  }
}

/** Minified or hashed names would change error fingerprints every release. */
export const KEEP_NAMES = {
  minify: false,
  rolldownOptions: {
    output: {
      preserveModules: true,
      entryFileNames: 'assets/[name].js',
      chunkFileNames: 'assets/[name].js',
      assetFileNames: 'assets/[name][extname]',
    },
  },
} satisfies UserConfig['build']

export function selfContainedPreload(): Plugin {
  return {
    name: 'uz:self-contained-preload',
    generateBundle(_options, bundle) {
      for (const [fileName, chunk] of Object.entries(bundle)) {
        if (chunk.type !== 'chunk') continue

        const requires = chunk.code
          .matchAll(/\brequire\(\s*(['"])([^'"]+)\1\s*\)/g)
          .map(match => match[2])
          .filter(id => id !== 'electron')
          .toArray()

        const dynamicImports = chunk.code.match(/\bimport\(/g) ?? []

        if (requires.length > 0 || dynamicImports.length > 0) {
          this.error(
            `${fileName} is not self-contained: ` +
              [
                ...requires.map(id => `require('${id}')`),
                ...dynamicImports.map(() => 'import()'),
              ].join(', ')
          )
        }
      }
    },
  }
}
