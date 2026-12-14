import {
  ApprovalGrantSchema,
  PermissionModeSchema,
} from '#modules/permissions/main'
import {BytesSchema, GIB, formatSize} from '#modules/sizes/main'
import {z} from 'zod'

export const ARCHIVE_EXTENSION = '.uzarchive'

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

export function spaceNeededFor(bytes: number) {
  return bytes + GIB
}

export function notEnoughSpace(needed: number, free: number) {
  return `saving the Archive needs ${formatSize(spaceNeededFor(needed))} free, with ${formatSize(GIB)} to spare, and only ${formatSize(free)} is free. Save it to another drive, or free up space.`
}

export function archiveFits(bytes: number, free: number) {
  return spaceNeededFor(bytes) <= free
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

/** An added or differing Tree's own Permission mode and grants, as archived. */
const ArchivedPermissionsSchema = z.strictObject({
  treeId: z.uuid(),
  title: z.string().nullable(),
  /** Null when it follows the global mode. */
  permissionMode: PermissionModeSchema.nullable(),
  /** Its "Always allow in this Tree" grants. */
  grants: z.array(ApprovalGrantSchema),
})

export type ArchivedPermissions = z.infer<typeof ArchivedPermissionsSchema>

/** A Tree here that uses its own Permission mode. */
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
  permissionMode: z.strictObject({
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
  /** Restored Trees that keep their "Always allow in this Tree" grants. */
  keepGrants: z.array(z.uuid()),
  /** Trees here that follow the archive's narrower global mode from now on. */
  switchToGlobal: z.array(z.uuid()),
})

export type RestoreRequest = z.infer<typeof RestoreRequestSchema>

export function restoreNotEnoughSpace(needed: number, free: number) {
  return `Restoring this Archive needs ${formatSize(spaceNeededFor(needed))} free, with ${formatSize(GIB)} to spare, and only ${formatSize(free)} is free. Free up space, then try again.`
}
