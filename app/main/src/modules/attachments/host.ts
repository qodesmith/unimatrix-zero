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

interface AttachmentDirs {
  store: string
  treeLinks: string
}

function linked({store, treeLinks}: AttachmentDirs, kept: string) {
  const link = path.join(treeLinks, path.relative(store, kept))
  fs.mkdirSync(path.dirname(link), {recursive: true, mode: 0o700})

  try {
    fs.linkSync(kept, link)
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? error.code : null

    if (code !== 'EEXIST' && code !== 'ENOENT') throw error
  }

  return link
}

export function makeTreeLinks(links: string, treeId: string) {
  fs.mkdirSync(treeLinksOf(links, treeId), {recursive: true, mode: 0o700})
}

export function treeLinksOf(links: string, treeId: string) {
  return path.join(links, treeId)
}

function keptOriginal(dir: string, row: AttachmentRow) {
  if (row.sha256 === null) throw new Error('An attachment has no copy.')

  return originalPath(dir, row.sha256, row.name)
}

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

  const folder = extractionPath(dirs.store, row.sha256, extraction.version)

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
    path: row.folderPath ?? linked(dirs, keptOriginal(dirs.store, row)),
    folder: row.folderPath !== null,
    inline:
      form === 'image' ? inlineImage(dirs.store, row) : form && {type: form},
    extraction: extractedFiles(dirs, row, form),
  }
}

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
