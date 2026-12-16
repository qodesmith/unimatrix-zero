import type {ReportFor} from '#modules/reports/main'
import type {ArchiveOf} from './use-archive'
import type {ArchiveContents, ArchivePart} from '@uz/contract/archives'

import {ARCHIVE_PARTS, OWN_FILES_UNREADABLE} from '@uz/contract/archives'
import {formatSize} from '@uz/contract/sizes'

const KEPT = 'in one file you can restore later'

const NO_SIGN_INS = 'Sign-ins are never included.'

const PART_LABELS: Record<ArchivePart, string> = {
  turns: 'Turns and System prompts',
  attachments: 'Attachments',
  treeFiles: 'The Tree’s files, every version',
  providerSessions: 'Provider sessions, so Threads continue exactly',
  appData: 'Settings, System prompt library and Themes',
}

const EVERY_TREES_FILES = 'Each Tree’s files, every version'

export function archiveLine(of: ArchiveOf, trees: number) {
  if (of.kind === 'tree') {
    return `Everything in this Tree, ${KEPT}, on this computer or another. ${NO_SIGN_INS}`
  }

  if (trees === 0)
    return `Your Settings, System prompt library and Themes, ${KEPT}. ${NO_SIGN_INS}`

  const which = trees === 1 ? 'Your 1 Tree' : `All ${trees} Trees`

  return `${which} plus your Settings, System prompt library and Themes, ${KEPT}. ${NO_SIGN_INS}`
}

export function partRows(of: ArchiveOf, parts: ArchiveContents['parts']) {
  const labels =
    of.kind === 'tree'
      ? PART_LABELS
      : {...PART_LABELS, treeFiles: EVERY_TREES_FILES}

  return ARCHIVE_PARTS.flatMap(part => {
    const bytes = parts[part]

    if (bytes === null) return []

    return [[labels[part], bytes === 0 ? 'none' : formatSize(bytes)] as const]
  })
}

export function missingAttachmentsLine(missing: number) {
  if (missing === 0) return null

  return missing === 1
    ? '1 attachment is missing and won’t be in the Archive.'
    : `${missing} attachments are missing and won’t be in the Archive.`
}

/** The refusal that asks the user to report it offers "Report a problem…". */
export function reportForRefusal(message: string): ReportFor | null {
  return message === OWN_FILES_UNREADABLE
    ? {kind: 'own-files-unreadable'}
    : null
}
