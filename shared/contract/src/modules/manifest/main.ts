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

const Sha256Schema = z.string().regex(/^[0-9a-f]{64}$/)

const ArchiveSchema = z.strictObject({
  format: z.literal('tar.gz'),
  entrypoint: z.string().min(1),
})

export const VendorBuildSchema = z.strictObject({
  url: z.url({protocol: /^https$/}),
  sha256: Sha256Schema,
  size: z.int().positive(),
  archive: ArchiveSchema.optional(),
})

export type VendorBuild = z.infer<typeof VendorBuildSchema>

export const VendorProgramSchema = z.strictObject({
  version: z.string().min(1),
  builds: z.record(PlatformSchema, VendorBuildSchema),
})

export type VendorProgram = z.infer<typeof VendorProgramSchema>

const LinuxHelperSchema = z.strictObject({
  version: z.string().min(1),
  builds: z.strictObject({
    'linux-arm64': VendorBuildSchema,
    'linux-x64': VendorBuildSchema,
  }),
})

/**
 * With the field absent, every Report uses the fallback: that is the kill
 * switch (ADR 0017).
 */
const ReportsChannelSchema = z.strictObject({
  relay: z.url({protocol: /^https$/}),
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
  issuesOpen: z.boolean(),
})

export type ReportsChannel = z.infer<typeof ReportsChannelSchema>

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

const LooseBuildSchema = z.object({
  ...VendorBuildSchema.shape,
  archive: z.object(ArchiveSchema.shape).optional(),
})

const LooseProgramSchema = z.object({
  ...VendorProgramSchema.shape,
  builds: z.looseRecord(PlatformSchema, LooseBuildSchema),
})

const LooseLinuxHelperSchema = z.object({
  ...LinuxHelperSchema.shape,
  builds: z.object({
    'linux-arm64': LooseBuildSchema,
    'linux-x64': LooseBuildSchema,
  }),
})

const LooseVendorProgramsSchema = z.object({
  claude: LooseProgramSchema,
  codex: LooseProgramSchema,
  git: LooseProgramSchema,
})

const LooseLinuxHelpersSchema = z.object({
  bubblewrap: LooseLinuxHelperSchema,
  socat: LooseLinuxHelperSchema,
})

const LooseReportsChannelSchema = z.object(ReportsChannelSchema.shape)

const LooseFixedSchema = z.object(FixedSchema.shape)

export const SignatureSchema = z.base64().length(88)

export const BundleInfoSchema = z.object({
  version: VersionSchema,
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  minShell: z.int().positive(),
})

export type BundleInfo = z.infer<typeof BundleInfoSchema>

const ListedBundleSchema = BundleInfoSchema.extend({
  sha256: Sha256Schema,
  size: z.int().positive(),
  signature: SignatureSchema,
  vendorPrograms: LooseVendorProgramsSchema,
  linuxHelpers: LooseLinuxHelpersSchema,
})

const ShellReleaseSchema = z.object({
  generation: z.int().positive(),
  tag: z.string().regex(/^shell-\d+$/),
  files: z.record(z.string().min(1), Sha256Schema),
})

/**
 * Signed with the release key, and not strict: an older bundle reads a newer
 * manifest (ADR 0007, ADR 0016).
 */
export const SignedManifestSchema = z.object({
  /** Never goes backward: a lower one is refused. */
  sequence: z.int().nonnegative(),
  expires: z.iso.datetime({offset: true}),
  bundles: z.array(ListedBundleSchema).min(1),
  shell: ShellReleaseSchema,
  reports: LooseReportsChannelSchema.optional(),
  fixed: z.array(LooseFixedSchema).optional(),
})

export type SignedManifest = z.infer<typeof SignedManifestSchema>
