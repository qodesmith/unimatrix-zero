import {z} from 'zod'

/**
 * A shell runs bundles released long after it, so these never change (ADR
 * 0007).
 */
export const SHELL_EVENTS = {
  /** The shell answers with a `Launch`; no answer in a dev run. */
  takeLaunch: 'uz:take-launch',
  /** The shell answers with the files macOS opened the app with. */
  takeOpenedFiles: 'uz:take-opened-files',
  /** Main is about to migrate: a `Migrating`. */
  migrating: 'uz:migrating',
  /** The database opened, migrations ran and the window rendered. */
  good: 'uz:bundle-good',
} as const

export const LaunchSchema = z.object({
  /** The bundle's product version. */
  version: z.string(),
  /** The major of the shell's own version (ADR 0007). */
  generation: z.int().positive(),
  /** The newest signed manifest that checked, its signature removed. */
  manifest: z.unknown().nullable(),
})

export type Launch = z.infer<typeof LaunchSchema>

/** What the shell puts back if the bundle never gets to "good". */
export const MigratingSchema = z.object({
  file: z.string(),
  /** Null when the database was new, so putting it back deletes it. */
  backup: z.string().nullable(),
})

export type Migrating = z.infer<typeof MigratingSchema>
