import {VersionSchema} from '#modules/diagnostics/main'
import {BytesSchema} from '#modules/sizes/main'
import {z} from 'zod'

export const DOWNLOAD_PAGE = 'https://unimatrixzero.dev'

export function releasePageOf(version: string) {
  return `https://github.com/qodesmith/unimatrix-zero/releases/tag/v${version}`
}

export const AppInfoSchema = z.strictObject({
  version: z.string(),
  shell: z.int().positive().nullable(),
  programs: z.strictObject({
    claude: z.string(),
    codex: z.string(),
    git: z.string(),
  }),
})

export type AppInfo = z.infer<typeof AppInfoSchema>

const UpdateFailureSchema = z.discriminatedUnion('reason', [
  z.strictObject({
    reason: z.literal('unfinished'),
    noSpace: z.strictObject({bytes: BytesSchema, free: BytesSchema}).nullable(),
  }),
  z.strictObject({reason: z.literal('unverified')}),
])

export type UpdateFailure = z.infer<typeof UpdateFailureSchema>

export const UpdateSchema = z.discriminatedUnion('status', [
  z.strictObject({status: z.literal('none')}),
  z.strictObject({status: z.literal('available'), version: VersionSchema}),
  z.strictObject({
    status: z.literal('downloading'),
    version: VersionSchema,
    percent: z.int().min(0).max(100),
  }),
  z.strictObject({status: z.literal('ready'), version: VersionSchema}),
  z.strictObject({
    status: z.literal('failed'),
    version: VersionSchema,
    failure: UpdateFailureSchema,
  }),
])

export type Update = z.infer<typeof UpdateSchema>

export const WhatsNewSchema = z.strictObject({
  version: VersionSchema,
  fixedReports: z.array(z.int().positive()),
})

export type WhatsNew = z.infer<typeof WhatsNewSchema>
