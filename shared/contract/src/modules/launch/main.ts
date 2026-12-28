import {z} from 'zod'

/** Never change these: shipped shells run newer bundles. */
export const SHELL_EVENTS = {
  takeLaunch: 'uz:take-launch',
  takeOpenedFiles: 'uz:take-opened-files',
  migrating: 'uz:migrating',
  good: 'uz:bundle-good',
} as const

export const UpdateSourceSchema = z.object({
  manifestUrl: z.url(),
  releasesUrl: z.url(),
  publicKey: z.string(),
})

export type UpdateSource = z.infer<typeof UpdateSourceSchema>

export const LaunchSchema = z.object({
  version: z.string(),
  generation: z.int().positive(),
  manifest: z.unknown().nullable(),
  updates: UpdateSourceSchema,
  failed: z.array(z.string()),
})

export type Launch = z.infer<typeof LaunchSchema>

export const MigratingSchema = z.object({
  file: z.string(),
  backup: z.string().nullable(),
})

export type Migrating = z.infer<typeof MigratingSchema>
