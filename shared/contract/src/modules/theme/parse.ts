import type {Theme} from './schema'

import {z} from 'zod'

import {
  MAX_THEME_NAME,
  REQUIRED_COLORS,
  ResolvedThemeModeSchema,
  THEME_VERSION,
  ThemeSchema,
} from './schema'

const VersionedSchema = z.looseObject({version: z.int().positive()})

type VersionedTheme = z.infer<typeof VersionedSchema>

export type ThemeUpgrade = (older: VersionedTheme) => VersionedTheme

/**
 * Entry `i` upgrades version `i + 1` to `i + 2`, so the format's current
 * version is one more than this list's length.
 */
const UPGRADES: readonly ThemeUpgrade[] = []

type Parsed<T> = {ok: true; value: T} | {ok: false; error: string}

const NOT_A_THEME = 'This file isn’t a theme.'

export function upgradeTheme(
  theme: VersionedTheme,
  upgrades: readonly ThemeUpgrade[] = UPGRADES
): Parsed<VersionedTheme> {
  if (theme.version > upgrades.length + 1) {
    return {
      ok: false,
      error:
        'This theme was made for a newer version of Unimatrix Zero. Update the app to use it.',
    }
  }

  return {
    ok: true,
    value: upgrades
      .slice(theme.version - 1)
      .reduce((older, upgrade) => upgrade(older), theme),
  }
}

const SHIKI_NEXT_STEP =
  'Check its spelling, or leave “shiki” out to use the app’s own code colors.'

const SET_NAMES = {light: 'The light set', dark: 'The dark set'}

function isRequiredColor(key: PropertyKey) {
  return REQUIRED_COLORS.some(required => required === key)
}

function ruleFor(key: PropertyKey) {
  switch (key) {
    case 'radius':
      return 'isn’t a size. Sizes look like 0.75rem or 12px, up to 2rem or 32px.'
    case 'font':
      return 'isn’t a list of font names. Fonts look like "Inter", sans-serif.'
    case 'shiki':
      return `isn’t the name of a code theme. ${SHIKI_NEXT_STEP}`
    default:
      return 'isn’t a color. Colors look like #1c1916.'
  }
}

function describeToken(set: string, key: PropertyKey, missing: boolean) {
  const token = `“${String(key)}”`

  if (missing && isRequiredColor(key)) {
    return `${set} needs a ${token} color.`
  }

  return `${set}’s ${token} ${ruleFor(key)}`
}

function describe(issue: z.core.$ZodIssue): string {
  const [first, key] = issue.path
  const missing = issue.code === 'invalid_type' && issue.input === undefined

  if (first === 'name') {
    return missing
      ? 'The theme needs a “name”.'
      : `The theme’s “name” must be text of 1 to ${MAX_THEME_NAME} characters.`
  }

  const set = ResolvedThemeModeSchema.safeParse(first)

  if (!set.success) {
    return issue.code === 'custom' ? issue.message : NOT_A_THEME
  }

  const setName = SET_NAMES[set.data]

  if (key === undefined) return `${setName} isn’t a list of tokens.`

  return describeToken(setName, key, missing)
}

interface ParseOptions {
  isShikiTheme?: (name: string) => boolean
}

function unknownShiki(theme: Theme, isShikiTheme: (name: string) => boolean) {
  for (const name of ResolvedThemeModeSchema.options) {
    const shiki = theme[name]?.shiki

    if (shiki !== undefined && !isShikiTheme(shiki)) {
      return `${SET_NAMES[name]}’s “shiki” names a code theme the app doesn’t have: ${shiki}. ${SHIKI_NEXT_STEP}`
    }
  }

  return null
}

function parseVersioned(text: string): Parsed<VersionedTheme> {
  let json: unknown

  try {
    json = JSON.parse(text)
  } catch {
    return {ok: false, error: `${NOT_A_THEME} It isn’t valid JSON.`}
  }

  const versioned = VersionedSchema.safeParse(json, {reportInput: true})

  if (versioned.success) return {ok: true, value: versioned.data}

  const hasVersion = versioned.error.issues.some(
    issue => issue.path[0] === 'version' && issue.input !== undefined
  )

  return {
    ok: false,
    error: hasVersion
      ? `The theme’s “version” isn’t a version number. Theme files use ${THEME_VERSION}.`
      : `${NOT_A_THEME} It has no version number.`,
  }
}

/**
 * Reads a Theme file or a stored Theme: upgrades an older version, drops
 * unknown keys, and answers a bad one with words a non-developer can act on.
 */
export function parseThemeFile(
  text: string,
  {isShikiTheme}: ParseOptions = {}
): Parsed<Theme> {
  const versioned = parseVersioned(text)

  if (!versioned.ok) return versioned

  const upgraded = upgradeTheme(versioned.value)

  if (!upgraded.ok) return upgraded

  const parsed = ThemeSchema.safeParse(upgraded.value, {reportInput: true})

  if (!parsed.success) {
    const [issue] = parsed.error.issues

    return {ok: false, error: issue ? describe(issue) : NOT_A_THEME}
  }

  const shikiError = isShikiTheme && unknownShiki(parsed.data, isShikiTheme)

  return shikiError
    ? {ok: false, error: shikiError}
    : {ok: true, value: parsed.data}
}
