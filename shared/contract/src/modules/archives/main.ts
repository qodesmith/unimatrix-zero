import {
  ApprovalGrantSchema,
  PermissionModeSchema,
} from '#modules/permissions/main'
import {BytesSchema, notEnoughSpaceFor} from '#modules/sizes/main'
import {z} from 'zod'

export const ARCHIVE_EXTENSION = '.uzarchive'

export const OWN_FILES_UNREADABLE =
  'Unimatrix Zero can’t read some of its own files, so it can’t make this Archive. Restart the app and try again, and if that doesn’t help, report the problem.'

export const ArchiveTargetSchema = z.discriminatedUnion('kind', [
  z.strictObject({kind: z.literal('tree'), treeId: z.uuid()}),
  z.strictObject({kind: z.literal('everything')}),
])

export type ArchiveTarget = z.infer<typeof ArchiveTargetSchema>

/** The order the Archive dialog lists them in. */
const ArchivePartsSchema = z.strictObject({
  turns: BytesSchema,
  attachments: BytesSchema,
  treeFiles: BytesSchema,
  providerSessions: BytesSchema,
  appData: BytesSchema.nullable(),
})

export const ARCHIVE_PARTS = ArchivePartsSchema.keyof().options

export type ArchivePart = keyof z.infer<typeof ArchivePartsSchema>

export const ArchiveContentsSchema = z.strictObject({
  name: z.string().min(1),
  trees: z.int().nonnegative(),
  parts: ArchivePartsSchema,
  total: BytesSchema,
  needed: BytesSchema,
  free: BytesSchema,
  missingAttachments: z.int().nonnegative(),
})

export type ArchiveContents = z.infer<typeof ArchiveContentsSchema>

export function notEnoughSpace(needed: number, free: number) {
  return `${notEnoughSpaceFor('saving the Archive', needed, free)}. Save it to another drive, or free up space.`
}

const TreeTurnsSchema = z.strictObject({
  treeId: z.uuid(),
  title: z.string().nullable(),
  turns: z.int().nonnegative(),
})

const DifferentTreeSchema = z.strictObject({
  treeId: z.uuid(),
  title: z.string().nullable(),
  archivedOnly: z.int().nonnegative(),
  localOnly: z.int().nonnegative(),
  keepsLinkedFolder: z.boolean(),
  /** Set only when the Turns match, and so is all that makes the Tree differ. */
  missing: z.enum(['files', 'attachments']).nullable(),
})

const ArchivedPermissionsSchema = z.strictObject({
  treeId: z.uuid(),
  title: z.string().nullable(),
  permissionMode: PermissionModeSchema.nullable(),
  grants: z.array(ApprovalGrantSchema),
})

export type ArchivedPermissions = z.infer<typeof ArchivedPermissionsSchema>

const OwnModeHereSchema = z.strictObject({
  treeId: z.uuid(),
  title: z.string().nullable(),
  permissionMode: PermissionModeSchema,
})

export const RestorePreviewSchema = z.strictObject({
  archiveId: z.uuid(),
  name: z.string().min(1),
  createdAt: z.iso.datetime(),
  added: z.array(TreeTurnsSchema),
  different: z.array(DifferentTreeSchema),
  same: z.array(TreeTurnsSchema),
  hasSettings: z.boolean(),
  globalMode: z.strictObject({
    here: PermissionModeSchema,
    archived: PermissionModeSchema.nullable(),
  }),
  archivedPermissions: z.array(ArchivedPermissionsSchema),
  ownModesHere: z.array(OwnModeHereSchema),
  needed: BytesSchema,
  free: BytesSchema,
})

export type RestorePreview = z.infer<typeof RestorePreviewSchema>

export const RestoreRequestSchema = z.strictObject({
  archiveId: z.uuid(),
  useArchived: z.array(z.uuid()),
  useSettings: z.boolean(),
  keepOwnModes: z.array(z.uuid()),
  keepGrants: z.array(z.uuid()),
  switchToGlobal: z.array(z.uuid()),
})

export type RestoreRequest = z.infer<typeof RestoreRequestSchema>

export function restoreNotEnoughSpace(needed: number, free: number) {
  return `${notEnoughSpaceFor('Restoring this Archive', needed, free)}. Free up space, then try again.`
}
