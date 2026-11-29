import type {Database} from '#modules/database/main'
import type {AttachmentRow} from './prompts'
import type {HostAttachment, InlineForm} from '@uz/contract/attachments'
import type {ProviderId} from '@uz/contract/providers'

import {ImageMediaTypeSchema, planInline} from '@uz/contract/attachments'
import fs from 'node:fs'
import path from 'node:path'

import {
  EXTRACTED_TEXT_NAME,
  extractionPath,
  originalPath,
  pageImageName,
  shrunkPath,
} from './originals'
import {extractionOf, rowsOf} from './prompts'

/** `dir` is the store every Tree shares, and `treeDir` one Tree's links into it. */
interface AttachmentDirs {
  dir: string
  treeDir: string
}

/**
 * Hard-links a kept file into the Tree's folder, at the place it has in the
 * store, and returns the link's path: the store is hidden from the Sandbox
 * (ADR 0018). A link that can't be made leaves a path that doesn't open, as a
 * copy gone from the store does.
 */
function linked({dir, treeDir}: AttachmentDirs, kept: string) {
  const link = path.join(treeDir, path.relative(dir, kept))

  try {
    fs.mkdirSync(path.dirname(link), {recursive: true, mode: 0o700})
    fs.linkSync(kept, link)
  } catch {
    // Already linked, or nothing to link to.
  }

  return link
}

function keptOriginal(dir: string, row: AttachmentRow) {
  if (row.sha256 === null) throw new Error('An attachment has no copy.')

  return originalPath(dir, row.sha256, row.name)
}

/** The host reads these itself, outside the Sandbox, so they name the store. */
function inlineImage(dir: string, row: AttachmentRow) {
  const shrunk =
    row.shrunkSha256 !== null && row.shrunkMediaType !== null
      ? {
          mediaType: row.shrunkMediaType,
          path: shrunkPath(dir, row.shrunkSha256, row.shrunkMediaType),
        }
      : null

  return {
    type: 'image' as const,
    mediaType: shrunk?.mediaType ?? ImageMediaTypeSchema.parse(row.mediaType),
    path: shrunk?.path ?? keptOriginal(dir, row),
  }
}

function extractedFiles(
  dirs: AttachmentDirs,
  row: AttachmentRow,
  form: InlineForm | null
): HostAttachment['extraction'] {
  const extraction = extractionOf(row)

  if (form === 'pdf' || row.sha256 === null || extraction?.status !== 'read') {
    return null
  }

  const folder = extractionPath(dirs.dir, row.sha256, extraction.version)

  return {
    text: extraction.text
      ? linked(dirs, path.join(folder, EXTRACTED_TEXT_NAME))
      : null,
    pageImages: extraction.pageImages.map(page => ({
      page,
      path: linked(dirs, path.join(folder, pageImageName(page))),
    })),
    imagesStopped: extraction.imagesStopped,
  }
}

function toHost(
  dirs: AttachmentDirs,
  row: AttachmentRow,
  form: InlineForm | null
): HostAttachment {
  return {
    name: row.name,
    path: row.folderPath ?? linked(dirs, keptOriginal(dirs.dir, row)),
    folder: row.folderPath !== null,
    inline:
      form === 'image' ? inlineImage(dirs.dir, row) : form && {type: form},
    extraction: extractedFiles(dirs, row, form),
  }
}

/**
 * Plans the whole Thread at once: each file goes inline by its Provider's rules
 * and media budget, and keeps its path (ADR 0022). Every path the Model is
 * given is a link in the Tree's own folder, made here if it is missing.
 */
export function hostAttachments(
  db: Pick<Database, 'select'>,
  dirs: AttachmentDirs,
  provider: ProviderId,
  promptIds: string[]
): HostAttachment[][] {
  const byPrompt = rowsOf(db, promptIds)
  const prompts = promptIds.map(promptId => byPrompt.get(promptId) ?? [])
  const {forms} = planInline(provider, prompts)

  return prompts.map((rows, promptAt) =>
    rows.map((row, at) => toHost(dirs, row, forms[promptAt]?.[at] ?? null))
  )
}
