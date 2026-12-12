import type {
  Command,
  CommandOutcome,
  CommandResult,
  CommandType,
} from '@uz/contract/commands'
import type {TreeFile, TreeFileDetails} from '@uz/contract/tree-files'

export type TreeFileCommand = Extract<Command, {type: `tree-file${string}`}>

export function isTreeFileCommand(
  command: Command
): command is TreeFileCommand {
  return command.type.startsWith('tree-file')
}

export function treeFile(
  path: string,
  fields: Partial<TreeFile> = {}
): TreeFile {
  return {
    id: crypto.randomUUID().replaceAll('-', ''),
    path,
    size: 12,
    change: null,
    ...fields,
  }
}

export type FakeSnapshot = CommandResult<'tree-files.list'>

export function fakeTreeFiles(
  snapshots: Record<string, FakeSnapshot>,
  fileDetails: Record<string, Partial<TreeFileDetails>> = {}
) {
  function describe(fileId: string): TreeFileDetails | null {
    for (const snapshot of Object.values(snapshots)) {
      const file = snapshot.files.find(one => one.id === fileId)

      if (file) {
        return {
          ...file,
          preview: 'text',
          tooLarge: false,
          notOpened: null,
          link: false,
          onDisk: snapshot.onDisk && file.change !== 'deleted',
          inLinkedFolder: false,
          editor: null,
          quickLook: false,
          fileManager: 'finder',
          modified: null,
          ...fileDetails[fileId],
        }
      }
    }

    return null
  }

  function answerTreeFile(
    command: TreeFileCommand
  ): CommandOutcome<CommandType> {
    if (command.type === 'tree-files.list') {
      return {
        ok: true,
        value: snapshots[command.replyId] ?? {
          files: [],
          onDisk: true,
          endsThread: true,
        },
      }
    }

    if (command.type === 'tree-files.save-copy') {
      return {ok: true, value: {saved: true}}
    }

    if (command.type === 'tree-files.show') return {ok: true, value: {}}

    const details = describe(command.fileId)

    if (!details) {
      return {ok: false, error: {code: 'not-found', message: 'Gone'}}
    }

    switch (command.type) {
      case 'tree-file.describe':
        return {ok: true, value: details}
      case 'tree-file.save-copy':
        return {ok: true, value: {saved: true}}
      case 'tree-file.thumbnail':
        return {ok: true, value: {dataUrl: null}}
      case 'tree-file.open':
      case 'tree-file.reveal':
        return {ok: true, value: {}}
      default:
        throw new Error('Unknown file command.')
    }
  }

  return answerTreeFile
}
