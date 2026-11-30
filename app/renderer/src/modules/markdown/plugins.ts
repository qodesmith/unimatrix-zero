import type {BundledLanguage} from 'shiki/langs'
import type {BundledTheme} from 'shiki/themes'
import type {
  DiagramPlugin,
  MathPlugin,
  PluginConfig,
  StreamdownProps,
} from 'streamdown'

import {shikiThemes} from '#modules/theme/main'
import {createCodePlugin} from '@streamdown/code'
import rehypeKatex from 'rehype-katex'
import remarkMath from 'remark-math'
import {bundledLanguages} from 'shiki/langs'
import {bundledThemes} from 'shiki/themes'
import {defaultRehypePlugins} from 'streamdown'

function isBundledTheme(name: string): name is BundledTheme {
  return Object.hasOwn(bundledThemes, name)
}

function bundledTheme(name: string): BundledTheme {
  if (!isBundledTheme(name)) {
    throw new Error(`Shiki ships no theme named "${name}"`)
  }

  return name
}

/** Shiki's names and aliases, which the code plugin matches a fence against. */
export function isCodeLanguage(name: string): name is BundledLanguage {
  return Object.hasOwn(bundledLanguages, name)
}

function codeThemes(): [BundledTheme, BundledTheme] {
  const [light, dark] = shikiThemes()

  return [bundledTheme(light), bundledTheme(dark)]
}

/** Drops `rehype-raw`, so HTML stays text (ADR 0014). */
function withoutRawHtml(): NonNullable<StreamdownProps['rehypePlugins']> {
  const {sanitize, harden} = defaultRehypePlugins

  if (!sanitize || !harden) {
    throw new Error(
      'Streamdown no longer ships its sanitize and harden plugins'
    )
  }

  return [sanitize, harden]
}

export const rehypePlugins = withoutRawHtml()

/**
 * Math runs after the sanitizer, so `trust: false` alone guards KaTeX's output
 * (ADR 0014). A single `$` would make "$5 and $10" math.
 */
const math: MathPlugin = {
  name: 'katex',
  type: 'math',
  remarkPlugin: [remarkMath, {singleDollarTextMath: false}],
  rehypePlugin: [
    rehypeKatex,
    {trust: false, strict: 'ignore', errorColor: 'var(--destructive)'},
  ],
}

export const plugins: PluginConfig = {
  code: createCodePlugin({themes: codeThemes()}),
  math,
}

const DIAGRAM = /^[ \t]*(?:```|~~~)[ \t]*mermaid\b/mu

/** Matches an unfinished fence too. */
export function hasDiagram(markdown: string) {
  return DIAGRAM.test(markdown)
}

let mermaid: DiagramPlugin | null = null
let loading: Promise<DiagramPlugin> | null = null

export function loadedMermaid() {
  return mermaid
}

const IMAGE_NODE = /@\{[^}]*\bimg\s*:/u

/**
 * Mermaid's image shape fetches its URL on draw, even in strict mode, so such
 * a diagram is an error (ADR 0014).
 */
function withoutImages(plugin: DiagramPlugin): DiagramPlugin {
  return {
    ...plugin,
    getMermaid(config) {
      const instance = plugin.getMermaid(config)

      return {
        ...instance,
        async render(id, source) {
          if (IMAGE_NODE.test(source)) {
            throw new Error('a diagram cannot show a remote image')
          }

          return instance.render(id, source)
        },
      }
    },
  }
}

export async function loadMermaid(): Promise<DiagramPlugin> {
  loading ??= import('@streamdown/mermaid').then(({createMermaidPlugin}) => {
    mermaid = withoutImages(
      createMermaidPlugin({config: {securityLevel: 'strict'}})
    )

    return mermaid
  })

  return loading
}
