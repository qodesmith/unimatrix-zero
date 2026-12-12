import type {ShownTheme} from '#modules/theme/main'
import type {MermaidConfig, createMermaidPlugin} from '@streamdown/mermaid'
import type {ResolvedThemeMode, Theme} from '@uz/contract/theme'
import type {BundledLanguage} from 'shiki/langs'
import type {BundledTheme} from 'shiki/themes'
import type {
  DiagramPlugin,
  MathPlugin,
  PluginConfig,
  StreamdownProps,
} from 'streamdown'

import {flatten, fontStack, resolveTheme} from '#modules/theme/main'
import {createCodePlugin} from '@streamdown/code'
import {hearth} from '@uz/contract/theme'
import rehypeKatex from 'rehype-katex'
import remarkMath from 'remark-math'
import {bundledLanguages} from 'shiki/langs'
import {bundledThemes} from 'shiki/themes'
import {defaultRehypePlugins} from 'streamdown'

export function isShikiTheme(name: string): name is BundledTheme {
  return Object.hasOwn(bundledThemes, name)
}

export function isCodeLanguage(name: string): name is BundledLanguage {
  return Object.hasOwn(bundledLanguages, name)
}

function codeTheme(theme: Theme, mode: ResolvedThemeMode): BundledTheme {
  const {set, tokens} = resolveTheme(theme, mode)
  const fallback = hearth[set].shiki

  if (isShikiTheme(tokens.shiki)) return tokens.shiki

  if (!isShikiTheme(fallback)) {
    throw new Error(`Shiki ships no theme named "${fallback}"`)
  }

  return fallback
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

const pluginsByCodeTheme = new Map<string, PluginConfig>()

/**
 * The code plugin for `theme`'s light and dark code themes, which the page's
 * `data-mode` picks between. A name Shiki doesn't ship takes Hearth's.
 */
export function pluginsFor(theme: Theme): PluginConfig {
  const themes: [BundledTheme, BundledTheme] = [
    codeTheme(theme, 'light'),
    codeTheme(theme, 'dark'),
  ]

  const key = themes.join(' ')
  const known = pluginsByCodeTheme.get(key)

  if (known) return known

  const plugins = {code: createCodePlugin({themes}), math}
  pluginsByCodeTheme.set(key, plugins)

  return plugins
}

const DIAGRAM = /^[ \t]*(?:```|~~~)[ \t]*mermaid\b/mu

/** Matches an unfinished fence too. */
export function hasDiagram(markdown: string) {
  return DIAGRAM.test(markdown)
}

type CreateMermaid = typeof createMermaidPlugin

let createMermaid: CreateMermaid | null = null
let loading: Promise<CreateMermaid> | null = null

export function loadedMermaid() {
  return createMermaid
}

/** Mermaid's color parser reads opaque colors only. */
export function mermaidConfig({set, tokens}: ShownTheme): MermaidConfig {
  const fontFamily = fontStack(tokens.font)

  function opaque(color: string) {
    return flatten(color, tokens.background)
  }

  return {
    securityLevel: 'strict',
    theme: 'base',
    fontFamily,
    themeVariables: {
      darkMode: set === 'dark',
      fontFamily,
      background: opaque(tokens.background),
      textColor: opaque(tokens.foreground),
      primaryColor: opaque(tokens.card),
      primaryTextColor: opaque(tokens['card-foreground']),
      primaryBorderColor: opaque(tokens.primary),
      lineColor: opaque(tokens['muted-foreground']),
      secondaryColor: opaque(tokens.secondary),
      tertiaryColor: opaque(tokens.muted),
      clusterBkg: opaque(tokens.muted),
      clusterBorder: opaque(tokens.border),
      noteBkgColor: opaque(tokens.prompt),
      noteTextColor: opaque(tokens['prompt-foreground']),
      noteBorderColor: opaque(tokens.primary),
    },
  }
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
      // Mermaid is one shared instance: a config makes it take this plugin's
      // Theme again before each draw, not only on the plugin's first.
      const instance = plugin.getMermaid(config ?? {})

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

export async function loadMermaid(): Promise<CreateMermaid> {
  loading ??= import('@streamdown/mermaid').then(module => {
    createMermaid = module.createMermaidPlugin

    return createMermaid
  })

  return loading
}

let latest: {key: string; plugin: DiagramPlugin} | null = null

/** Built again only when the colors Mermaid is handed change. */
export function themedMermaid(
  create: CreateMermaid,
  shown: ShownTheme
): DiagramPlugin {
  const config = mermaidConfig(shown)
  const key = JSON.stringify(config)

  if (latest?.key !== key) {
    latest = {key, plugin: withoutImages(create({config}))}
  }

  return latest.plugin
}
