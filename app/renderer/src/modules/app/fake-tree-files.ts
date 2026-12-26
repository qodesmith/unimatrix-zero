import type {Answers} from '#modules/test-main/main'
import type {CommandResult} from '@uz/contract/commands'
import type {TreeFile, TreeFileDetails} from '@uz/contract/tree-files'

const GONE = {ok: false, error: {code: 'not-found', message: 'Gone'}} as const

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
): Answers {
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

  return {
    'tree-files.list': ({replyId}) => ({
      ok: true,
      value: snapshots[replyId] ?? {files: [], onDisk: true, endsThread: true},
    }),
    'tree-files.save-copy': () => ({ok: true, value: {saved: true}}),
    'tree-files.show': () => ({ok: true, value: {}}),
    'tree-file.describe': ({fileId}) => {
      const value = describe(fileId)

      return value ? {ok: true, value} : GONE
    },
    'tree-file.save-copy': ({fileId}) =>
      describe(fileId) ? {ok: true, value: {saved: true}} : GONE,
    'tree-file.thumbnail': ({fileId}) =>
      describe(fileId) ? {ok: true, value: {dataUrl: null}} : GONE,
    'tree-file.open': ({fileId}) =>
      describe(fileId) ? {ok: true, value: {}} : GONE,
    'tree-file.reveal': ({fileId}) =>
      describe(fileId) ? {ok: true, value: {}} : GONE,
  }
}
