import {VendorBuildSchema} from '#modules/manifest/main'
import {z} from 'zod'

const ProgramTargetSchema = z.strictObject({
  path: z.string().min(1),
  build: VendorBuildSchema,
  developerCopy: z.literal(true).optional(),
})

export const SignInRequestSchema = z.strictObject({
  program: ProgramTargetSchema.nullable(),
  configDir: z.string().min(1),
  developerDir: z.string().min(1).optional(),
  gitFolder: z.string().min(1).optional(),
  adminFolder: z.string().min(1).optional(),
  helpers: z
    .strictObject({
      folder: z.string().min(1),
      programs: z.array(ProgramTargetSchema),
    })
    .optional(),
})

export type SignInRequest = z.infer<typeof SignInRequestSchema>
