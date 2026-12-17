import {
  ApprovalGrantSchema,
  PermissionModeSchema,
} from '#modules/permissions/main'
import {BytesSchema, notEnoughSpaceFor} from '#modules/sizes/main'
import {z} from 'zod'

export const ARCHIVE_EXTENSION = '.uzarchive'

/**
 * Main's words when an Archive can't read the app's own files. Its refusal has
 * no code of its own, so the window tells it apart by these words and offers
 * "Report a problem…".
 */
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
  /** Settings, the library and Themes; null for one Tree. */
  appData: BytesSchema.nullable(),
})

export const ARCHIVE_PARTS = ArchivePartsSchema.keyof().options

export type ArchivePart = keyof z.infer<typeof ArchivePartsSchema>

export const ArchiveContentsSchema = z.strictObject({
  name: z.string().min(1),
  trees: z.int().nonnegative(),
  parts: ArchivePartsSchema,
  total: BytesSchema,
  /** The Archive plus the bundles that wait beside it until they are zipped. */
  needed: BytesSchema,
  /** On the disk that holds the app's data. */
  free: BytesSchema,
  /** Attachments whose original is gone from disk. */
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

/** A Tree here whose Turns differ from the archived one's. */
const DifferentTreeSchema = z.strictObject({
  treeId: z.uuid(),
  title: z.string().nullable(),
  /** What Keep mine leaves out. */
  archivedOnly: z.int().nonnegative(),
  /** What Use archived deletes. */
  localOnly: z.int().nonnegative(),
  /** Whether Use archived leaves the Tree working in its Linked folder. */
  keepsLinkedFolder: z.boolean(),
})

const ArchivedPermissionsSchema = z.strictObject({
  treeId: z.uuid(),
  title: z.string().nullable(),
  /** Null when it follows the global mode. */
  permissionMode: PermissionModeSchema.nullable(),
  grants: z.array(ApprovalGrantSchema),
})

export type ArchivedPermissions = z.infer<typeof ArchivedPermissionsSchema>

const OwnModeHereSchema = z.strictObject({
  treeId: z.uuid(),
  title: z.string().nullable(),
  permissionMode: PermissionModeSchema,
})

/** What a Restore would write, shown before anything is (ADR 0011). */
export const RestorePreviewSchema = z.strictObject({
  /** Main keeps the file's path under this id; the window never sees it. */
  archiveId: z.uuid(),
  name: z.string().min(1),
  createdAt: z.iso.datetime(),
  added: z.array(TreeTurnsSchema),
  different: z.array(DifferentTreeSchema),
  same: z.array(TreeTurnsSchema),
  /** Only an Archive of everything holds Settings. */
  hasSettings: z.boolean(),
  /** The global Permission mode here, and the archive's when it holds one. */
  globalMode: z.strictObject({
    here: PermissionModeSchema,
    archived: PermissionModeSchema.nullable(),
  }),
  /** The added and differing Trees with an own mode or grants. */
  archivedPermissions: z.array(ArchivedPermissionsSchema),
  ownModesHere: z.array(OwnModeHereSchema),
  /**
   * What the Trees not Already here and the Settings unzip to, plus each of
   * those Trees' store bundles again as it is fetched. A Restore of fewer
   * Trees needs less.
   */
  needed: BytesSchema,
  /** On the disk that holds the app's data. */
  free: BytesSchema,
})

export type RestorePreview = z.infer<typeof RestorePreviewSchema>

export const RestoreRequestSchema = z.strictObject({
  archiveId: z.uuid(),
  /** The differing Trees to replace; every other one keeps yours. */
  useArchived: z.array(z.uuid()),
  useSettings: z.boolean(),
  /** Restored Trees that keep an own mode wider than the global one. */
  keepOwnModes: z.array(z.uuid()),
  keepGrants: z.array(z.uuid()),
  /** Trees here that follow the archive's narrower global mode from now on. */
  switchToGlobal: z.array(z.uuid()),
})

export type RestoreRequest = z.infer<typeof RestoreRequestSchema>

export function restoreNotEnoughSpace(needed: number, free: number) {
  return `${notEnoughSpaceFor('Restoring this Archive', needed, free)}. Free up space, then try again.`
}
