import type {Command, TreeFileOpenWith} from '@uz/contract/commands'
import type {TreeFileDetails} from '@uz/contract/tree-files'

type OpenWith = Exclude<TreeFileOpenWith, 'quick-look'>

interface FileAction {
  label: string
  command: Command
}

const NOT_OPENED = {
  program:
    'This file is marked as a program, and the app never opens programs.',
  'not-a-document':
    'The app opens only documents, and this kind of file can run as a program.',
} satisfies Record<NonNullable<TreeFileDetails['notOpened']>, string>

export const REVEAL = {
  finder: 'Reveal in Finder',
  explorer: 'Show in File Explorer',
  other: 'Show in folder',
} satisfies Record<TreeFileDetails['fileManager'], string>

export function notOpenedNote({notOpened}: TreeFileDetails) {
  return notOpened === null ? null : NOT_OPENED[notOpened]
}

export function fileActionsOf(details: TreeFileDetails): FileAction[] {
  const fileId = details.id

  function open(label: string, how: OpenWith): FileAction {
    return {label, command: {type: 'tree-file.open', fileId, with: how}}
  }

  const reveal: FileAction = {
    label: REVEAL[details.fileManager],
    command: {type: 'tree-file.reveal', fileId},
  }

  const saveCopy: FileAction = {
    label: 'Save a copy…',
    command: {type: 'tree-file.save-copy', fileId},
  }

  if (details.change === 'deleted') return [saveCopy]

  const editor =
    details.editor === null ? [] : [open(`Open in ${details.editor}`, 'editor')]

  if (details.notOpened !== null) {
    return details.onDisk ? [reveal, ...editor] : [saveCopy]
  }

  const browser =
    details.preview === 'html' ? [open('Open in browser', 'browser')] : []

  if (!details.onDisk) {
    return [...browser, open('Open this version', 'default-app'), saveCopy]
  }

  return [
    ...(details.inLinkedFolder ? editor : []),
    ...browser,
    open('Open in default app', 'default-app'),
    reveal,
    ...(details.inLinkedFolder ? [] : editor),
  ]
}
