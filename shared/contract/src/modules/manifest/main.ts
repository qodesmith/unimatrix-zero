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

/**
 * The signed manifest's copies of the pieces above, not strict: a newer
 * manifest may add a field or a platform, and an older bundle keeps what it
 * knows.
 */
const LooseBuildSchema = z.object({
  ...VendorBuildSchema.shape,
  archive: z
    .object({
      format: z.literal('tar.gz'),
      entrypoint: z.string().min(1),
    })
    .optional(),
})

const LooseProgramSchema = z.object({
  version: z.string().min(1),
  builds: z.looseRecord(PlatformSchema, LooseBuildSchema),
})

const LooseLinuxHelperSchema = z.object({
  version: z.string().min(1),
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

const Sha256Schema = z.string().regex(/^[0-9a-f]{64}$/)

/** An Ed25519 signature, base64. */
export const SignatureSchema = z.base64().length(88)

/**
 * What a bundle says of itself, in the `bundle.json` packed in its `.asar`, so
 * its signature covers it (ADR 0007).
 */
export const BundleInfoSchema = z.object({
  version: VersionSchema,
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  minShell: z.int().positive(),
})

export type BundleInfo = z.infer<typeof BundleInfoSchema>

/**
 * A bundle as the signed manifest lists it, with the vendor programs it runs:
 * an older shell takes an older bundle, with that bundle's programs.
 */
const ListedBundleSchema = BundleInfoSchema.extend({
  sha256: Sha256Schema,
  size: z.int().positive(),
  /** Ed25519 over the `.asar`'s bytes, so a bundle checks on its own. */
  signature: SignatureSchema,
  vendorPrograms: LooseVendorProgramsSchema,
  linuxHelpers: LooseLinuxHelpersSchema,
})

/** The newest shell, which every shell updates to (ADR 0007). */
const ShellReleaseSchema = z.object({
  generation: z.int().positive(),
  tag: z.string().regex(/^shell-\d+$/),
  /** Installer file name to its SHA-256. */
  files: z.record(z.string().min(1), Sha256Schema),
})

/**
 * The manifest on the project site, signed with the release key (ADR 0007,
 * ADR 0016). Not strict: an older bundle reads a manifest newer bundles wrote,
 * and keeps what it knows.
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
