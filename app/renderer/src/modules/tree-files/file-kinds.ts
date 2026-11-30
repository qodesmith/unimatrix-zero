import type {TreeFileDetails} from '@uz/contract/tree-files'
import type {LucideIcon} from 'lucide-react'

import {
  FileArchiveIcon,
  FileAudioIcon,
  FileCodeIcon,
  FileIcon,
  FileImageIcon,
  FileSpreadsheetIcon,
  FileTerminalIcon,
  FileTextIcon,
  FileVideoIcon,
  LinkIcon,
} from 'lucide-react'

export function baseName(path: string) {
  return path.split('/').at(-1) ?? path
}

export function extensionOf(path: string) {
  const name = baseName(path)
  const dot = name.lastIndexOf('.')

  return dot <= 0 ? '' : name.slice(dot + 1).toLowerCase()
}

export function typeName(path: string) {
  const extension = extensionOf(path)

  return extension === '' ? 'File' : `${extension.toUpperCase()} file`
}

const BY_PREVIEW = {
  image: FileImageIcon,
  audio: FileAudioIcon,
  video: FileVideoIcon,
  pdf: FileTextIcon,
  markdown: FileTextIcon,
  csv: FileSpreadsheetIcon,
  html: FileCodeIcon,
  text: FileCodeIcon,
  other: null,
} satisfies Record<TreeFileDetails['preview'], LucideIcon | null>

const BY_EXTENSION = new Map([
  ['zip', FileArchiveIcon],
  ['gz', FileArchiveIcon],
  ['tar', FileArchiveIcon],
  ['7z', FileArchiveIcon],
  ['xlsx', FileSpreadsheetIcon],
  ['xls', FileSpreadsheetIcon],
  ['numbers', FileSpreadsheetIcon],
  ['docx', FileTextIcon],
  ['doc', FileTextIcon],
  ['pages', FileTextIcon],
  ['rtf', FileTextIcon],
])

export function iconOf(details: TreeFileDetails): LucideIcon {
  if (details.link) return LinkIcon

  if (details.notOpened === 'program') return FileTerminalIcon

  return (
    BY_PREVIEW[details.preview] ??
    BY_EXTENSION.get(extensionOf(details.path)) ??
    FileIcon
  )
}

export type Drawn = 'markdown' | 'csv' | 'html' | 'svg' | 'mermaid'

const MERMAID_EXTENSIONS = new Set(['mermaid', 'mmd'])

/** `null` for a file with no drawn view beside its text. */
export function drawnOf({
  path,
  preview,
}: Pick<TreeFileDetails, 'path' | 'preview'>): Drawn | null {
  switch (preview) {
    case 'markdown':
    case 'csv':
    case 'html':
      return preview
    case 'image':
      return extensionOf(path) === 'svg' ? 'svg' : null
    case 'text':
      return MERMAID_EXTENSIONS.has(extensionOf(path)) ? 'mermaid' : null
    case 'audio':
    case 'video':
    case 'pdf':
    case 'other':
      return null
    default:
      throw new Error('Unknown preview.')
  }
}
