import {VendorBuildSchema} from '#modules/manifest/main'
import {z} from 'zod'

const ProgramTargetSchema = z.strictObject({
  path: z.string().min(1),
  build: VendorBuildSchema,
})

export const SignInRequestSchema = z.strictObject({
  /** Null when the manifest names none; only the fake driver accepts that. */
  program: ProgramTargetSchema.nullable(),
  configDir: z.string().min(1),
  developerDir: z.string().min(1).optional(),
  /** Windows and Linux: goes last on `PATH`, so the user's own `git` wins. */
  gitFolder: z.string().min(1).optional(),
  /** Goes last on `PATH`. */
  adminFolder: z.string().min(1).optional(),
  /** Linux: bubblewrap and socat, first on `claude`'s `PATH` (ADR 0018). */
  helpers: z
    .strictObject({
      folder: z.string().min(1),
      programs: z.array(ProgramTargetSchema),
    })
    .optional(),
})

export type SignInRequest = z.infer<typeof SignInRequestSchema>
