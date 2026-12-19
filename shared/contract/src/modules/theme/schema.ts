import {z} from 'zod'

const HEX = /^#(?:[\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/iu

const color = z.string().regex(HEX)

const RADIUS = /^(?<amount>\d+(?:\.\d+)?)(?<unit>rem|px)$/u

const MAX_RADIUS = {rem: 2, px: 32}

const radius = z.string().refine(value => {
  const {amount, unit} = RADIUS.exec(value)?.groups ?? {}

  return (unit === 'rem' || unit === 'px') && Number(amount) <= MAX_RADIUS[unit]
})

/** CSS refuses these as a bare family name, which drops the whole stack. */
const KEYWORD = String.raw`\s*(?:inherit|initial|unset|revert|revert-layer|default)\s*(?:,|$)`

const FAMILY = String.raw`(?:'[^'\\;{}]+'|"[^"\\;{}]+"|(?!${KEYWORD})[\p{L}\d _-]+)`

const FONT = new RegExp(
  String.raw`^\s*${FAMILY}(?:\s*,\s*${FAMILY})*\s*$`,
  'iu'
)

/** Family names only: the app adds its own fallback stack after them. */
const font = z.string().max(200).regex(FONT)

export const REQUIRED_COLORS = ['background', 'foreground', 'primary'] as const

/** Worked out from the required three when a Theme leaves it out. */
const blended = color.optional()

/** As a Theme's author writes it. Unknown keys are dropped, not refused. */
export const ThemeSetSchema = z.object({
  background: color,
  foreground: color,
  primary: color,
  card: blended,
  'card-foreground': blended,
  popover: blended,
  'popover-foreground': blended,
  'primary-foreground': blended,
  secondary: blended,
  'secondary-foreground': blended,
  muted: blended,
  'muted-foreground': blended,
  accent: blended,
  'accent-foreground': blended,
  destructive: blended,
  success: blended,
  warning: blended,
  border: blended,
  input: blended,
  ring: blended,
  sidebar: blended,
  'sidebar-foreground': blended,
  'sidebar-border': blended,
  'sidebar-accent': blended,
  'sidebar-accent-foreground': blended,
  'sidebar-primary': blended,
  'sidebar-primary-foreground': blended,
  'sidebar-ring': blended,
  overlay: blended,
  'canvas-background': blended,
  'canvas-dots': blended,
  'canvas-edge': blended,
  'thread-highlight': blended,
  prompt: blended,
  'prompt-foreground': blended,
  radius: radius.optional(),
  font: font.optional(),
  shiki: z.string().min(1).optional(),
})

export type ThemeSet = z.infer<typeof ThemeSetSchema>

/** Every token, after blending and the built-in Theme's fallbacks. */
export type ThemeTokens = Required<ThemeSet>

export const THEME_VERSION = 1

export const MAX_THEME_NAME = 60

const ThemeNameSchema = z.string().trim().min(1).max(MAX_THEME_NAME)

function themeSchemaOf<Set extends z.ZodType>(
  set: Set,
  object: typeof z.object | typeof z.strictObject
) {
  return object({
    version: z.literal(THEME_VERSION),
    name: ThemeNameSchema,
    light: set.optional(),
    dark: set.optional(),
  }).refine(theme => theme.light !== undefined || theme.dark !== undefined, {
    error: 'A theme needs a light set, a dark set, or both.',
  })
}

export const ThemeSchema = themeSchemaOf(ThemeSetSchema, z.object)

/** For the import command, which refuses unknown keys instead of dropping them. */
export const StrictThemeSchema = themeSchemaOf(
  z.strictObject(ThemeSetSchema.shape),
  z.strictObject
)

export type Theme = z.infer<typeof ThemeSchema>

export interface BuiltInTheme extends Theme {
  light: ThemeTokens
  dark: ThemeTokens
}

export const BuiltInThemeIdSchema = z.enum(['hearth'])

export const ThemeIdSchema = z.union([BuiltInThemeIdSchema, z.uuid()])

export type ThemeId = z.infer<typeof ThemeIdSchema>

export const ThemeEntrySchema = z.strictObject({
  id: ThemeIdSchema,
  builtIn: z.boolean(),
  theme: ThemeSchema,
})

export type ThemeEntry = z.infer<typeof ThemeEntrySchema>

export const ThemeListSchema = z.array(ThemeEntrySchema)

export type ThemeList = z.infer<typeof ThemeListSchema>

export const ResolvedThemeModeSchema = z.enum(['light', 'dark'])

export type ResolvedThemeMode = z.infer<typeof ResolvedThemeModeSchema>

/** The one set a single-set Theme shows in every mode, else null. */
export function onlySet(theme: Theme): ResolvedThemeMode | null {
  if (theme.light && theme.dark) return null

  return theme.light ? 'light' : 'dark'
}
