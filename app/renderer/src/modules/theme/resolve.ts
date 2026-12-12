import type {
  ResolvedThemeMode,
  Theme,
  ThemeSet,
  ThemeTokens,
} from '@uz/contract/theme'

import {ThemeSetSchema, hearth} from '@uz/contract/theme'

import {contrast, flatten, isDarker, mix, tint} from './color'

/** The Theme on screen: the set it shows and every token, worked out. */
export interface ShownTheme {
  theme: Theme
  set: ResolvedThemeMode
  tokens: ThemeTokens
}

type Colors = Omit<ThemeTokens, 'radius' | 'font' | 'shiki'>

type Followers =
  | 'popover'
  | 'popover-foreground'
  | 'accent-foreground'
  | 'ring'
  | 'sidebar-border'
  | 'sidebar-primary'
  | 'sidebar-primary-foreground'
  | 'sidebar-ring'
  | 'thread-highlight'

const WHITE = '#ffffff'
const BLACK = '#000000'

/**
 * Three colors can't say what red means in a Theme, so status colors are
 * fixed hues pulled a little toward the foreground to read on its background.
 */
const STATUS = {destructive: '#d9443a', success: '#4a9a63', warning: '#c58b1b'}

const TOKEN_KEYS = ThemeSetSchema.keyof().options

/** Every color but the ones that copy another, from the set's three. */
function blend({background, foreground, primary}: ThemeSet) {
  const dark = isDarker(background, foreground)
  const solidPrimary = flatten(primary, background)

  const onPrimary =
    contrast(solidPrimary, background) >= contrast(solidPrimary, foreground)
      ? background
      : foreground

  return {
    background,
    foreground,
    primary,
    card: dark
      ? mix(background, foreground, 0.05)
      : mix(background, WHITE, 0.6),
    'card-foreground': foreground,
    'primary-foreground': onPrimary,
    secondary: mix(background, foreground, 0.06),
    'secondary-foreground': foreground,
    muted: mix(background, foreground, 0.05),
    'muted-foreground': mix(foreground, background, 0.35),
    accent: tint(foreground, 0.08),
    destructive: mix(STATUS.destructive, foreground, 0.2),
    success: mix(STATUS.success, foreground, 0.2),
    warning: mix(STATUS.warning, foreground, 0.2),
    border: tint(foreground, 0.12),
    input: tint(foreground, 0.16),
    sidebar: dark
      ? mix(background, BLACK, 0.15)
      : mix(background, foreground, 0.03),
    'sidebar-foreground': foreground,
    'sidebar-accent': tint(foreground, 0.08),
    'sidebar-accent-foreground': foreground,
    overlay: dark
      ? tint(mix(background, BLACK, 0.6), 0.4)
      : tint(foreground, 0.2),
    'canvas-background': dark
      ? mix(background, BLACK, 0.08)
      : mix(background, foreground, 0.02),
    'canvas-dots': mix(background, foreground, 0.12),
    'canvas-edge': mix(background, foreground, 0.27),
    prompt: mix(background, primary, 0.14),
    'prompt-foreground': mix(foreground, primary, 0.12),
  } satisfies Omit<Colors, Followers>
}

/** Colors that copy another, so a Theme's own `card` reaches its popovers. */
function follow(colors: Omit<Colors, Followers>): Pick<Colors, Followers> {
  return {
    popover: colors.card,
    'popover-foreground': colors['card-foreground'],
    'accent-foreground': colors.foreground,
    ring: colors.primary,
    'sidebar-border': colors.border,
    'sidebar-primary': colors.primary,
    'sidebar-primary-foreground': colors['primary-foreground'],
    'sidebar-ring': colors.primary,
    'thread-highlight': colors.primary,
  }
}

function givenTokens(set: ThemeSet): Partial<ThemeTokens> {
  const tokens: Partial<ThemeTokens> = {}

  for (const key of TOKEN_KEYS) {
    const value = set[key]

    if (value !== undefined) tokens[key] = value
  }

  return tokens
}

/** The one set a single-set Theme shows in every mode, else null. */
export function onlySet(theme: Theme): ResolvedThemeMode | null {
  if (theme.light && theme.dark) return null

  return theme.light ? 'light' : 'dark'
}

/**
 * A missing radius, font or code theme comes from Hearth's set of the same name
 * (ADR 0009).
 */
export function resolveTheme(
  theme: Theme,
  mode: ResolvedThemeMode
): ShownTheme {
  const set = onlySet(theme) ?? mode
  const authored = theme[set] ?? hearth[set]
  const own = givenTokens(authored)
  const blended = {...blend(authored), ...own}
  const {radius, font, shiki} = hearth[set]

  return {
    theme,
    set,
    tokens: {
      ...blended,
      ...follow(blended),
      radius,
      font,
      shiki,
      ...own,
    },
  }
}

/** The app's own fallbacks follow a Theme's font names. */
export function fontStack(font: string) {
  return `${font}, ui-sans-serif, system-ui, sans-serif`
}
