import type {CommandResult} from '@uz/contract/commands'
import type {TreeFile} from '@uz/contract/tree-files'
import type {Tree} from '@uz/contract/trees'

export interface FolderState {
  linkedFolder: Tree['linkedFolder']
  replyBeingWritten: boolean
}

type Listed = Omit<CommandResult<'tree-files.list'>, 'files'> & {
  files: readonly Pick<TreeFile, 'change'>[]
}

const TRY_PUT = 'choose “Put this Thread in the folder” from the ⋮ menu above.'

/** A Thread the folder will switch to gets no folder of its own. */
function notOnDiskText(endsThread: boolean, folderWaits: boolean) {
  if (!endsThread) return 'These files are as they were at an earlier Turn.'

  const lastReply = 'This Thread’s files are as its last Reply left them.'

  return folderWaits
    ? lastReply
    : `${lastReply} Its own folder is made again when you send a Prompt from it.`
}

/**
 * With sync on, main switches the folder only once the Reply being written
 * finishes, and never while no Thread is in the folder. The folder never
 * goes back to an earlier Turn, so those show no sync notes.
 */
export function filesNotes(
  {linkedFolder, replyBeingWritten}: FolderState,
  replyId: string,
  {files, onDisk, endsThread}: Listed
) {
  const synced = linkedFolder?.sync === true

  const mayWait =
    synced &&
    replyBeingWritten &&
    linkedFolder.replyId !== null &&
    linkedFolder.replyId !== replyId

  const failure =
    linkedFolder?.syncFailure?.replyId === replyId
      ? linkedFolder.syncFailure.message
      : null

  const sync = endsThread
    ? [
        ...(mayWait
          ? [
              [
                'The folder switches to this Thread once the AI finishes its Reply.',
              ],
            ]
          : []),
        ...(synced && linkedFolder.replyId === null
          ? [
              [
                `The folder’s files aren’t part of any Thread, so the folder isn’t kept in sync until a Thread is in it. To put this one there, ${TRY_PUT}`,
              ],
            ]
          : []),
        ...(failure === null
          ? []
          : [
              [
                `The folder couldn’t switch to this Thread. ${failure}`,
                `To try again, ${TRY_PUT}`,
              ],
            ]),
      ]
    : []

  return {
    sync,
    notOnDisk: onDisk
      ? null
      : {
          text: notOnDiskText(endsThread, mayWait),
          saves: files.some(file => file.change !== 'deleted'),
        },
  }
}
