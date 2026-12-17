import {FingerprintSchema, VersionSchema} from '#modules/diagnostics/main'
import {z} from 'zod'

export const PlatformSchema = z.enum([
  'darwin-arm64',
  'darwin-x64',
  'linux-arm64',
  'linux-x64',
  'win32-arm64',
  'win32-x64',
])

export type Platform = z.infer<typeof PlatformSchema>

export const VendorBuildSchema = z.strictObject({
  url: z.url({protocol: /^https$/}),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  size: z.int().positive(),
  archive: z
    .strictObject({
      format: z.literal('tar.gz'),
      entrypoint: z.string().min(1),
    })
    .optional(),
})

export type VendorBuild = z.infer<typeof VendorBuildSchema>

export const VendorProgramSchema = z.strictObject({
  version: z.string().min(1),
  builds: z.record(PlatformSchema, VendorBuildSchema),
})

export type VendorProgram = z.infer<typeof VendorProgramSchema>

/** Built by the app's own CI, for Linux alone (ADR 0018). */
const LinuxHelperSchema = z.strictObject({
  version: z.string().min(1),
  builds: z.strictObject({
    'linux-arm64': VendorBuildSchema,
    'linux-x64': VendorBuildSchema,
  }),
})

/**
 * Where Reports go (ADR 0017). With the field absent, every Report uses the
 * fallback: that is the kill switch.
 */
const ReportsChannelSchema = z.strictObject({
  relay: z.url({protocol: /^https$/}),
  /** The repo the relay files into, as `owner/name`. */
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
  /** False while the repo is private, so "Sent as #123" never links to a 404. */
  issuesOpen: z.boolean(),
})

export type ReportsChannel = z.infer<typeof ReportsChannelSchema>

/**
 * An issue closed as fixed, the first app version with the fix, its
 * fingerprints and the issues closed as its duplicates (ADR 0007).
 */
const FixedSchema = z.strictObject({
  issue: z.int().positive(),
  version: VersionSchema,
  fingerprints: z.array(FingerprintSchema),
  duplicates: z.array(z.int().positive()),
})

export const ManifestSchema = z.strictObject({
  reports: ReportsChannelSchema.optional(),
  fixed: z.array(FixedSchema).optional(),
  vendorPrograms: z.strictObject({
    claude: VendorProgramSchema,
    codex: VendorProgramSchema,
    git: VendorProgramSchema,
  }),
  linuxHelpers: z.strictObject({
    bubblewrap: LinuxHelperSchema,
    socat: LinuxHelperSchema,
  }),
})

export type Manifest = z.infer<typeof ManifestSchema>
