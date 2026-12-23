import {z} from 'zod'

/**
 * A shell runs bundles released long after it, so these never change (ADR
 * 0007).
 */
export const SHELL_EVENTS = {
  takeLaunch: 'uz:take-launch',
  takeOpenedFiles: 'uz:take-opened-files',
  migrating: 'uz:migrating',
  good: 'uz:bundle-good',
} as const

export const LaunchSchema = z.object({
  version: z.string(),
  generation: z.int().positive(),
  manifest: z.unknown().nullable(),
})

export type Launch = z.infer<typeof LaunchSchema>

export const MigratingSchema = z.object({
  file: z.string(),
  /** Null when the database was new, so putting it back deletes it. */
  backup: z.string().nullable(),
})

export type Migrating = z.infer<typeof MigratingSchema>
