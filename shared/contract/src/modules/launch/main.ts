import {z} from 'zod'

/** Never change these: shipped shells run newer bundles. */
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
  backup: z.string().nullable(),
})

export type Migrating = z.infer<typeof MigratingSchema>
