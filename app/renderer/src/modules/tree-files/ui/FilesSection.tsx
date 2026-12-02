import type {Tree} from '@uz/contract/trees'
import type {ReactNode} from 'react'

import {Refusal, useCommand} from '#modules/bridge/main'
import {Button} from '#shadcn/ui/button'

import {
  useOpenTreeFile,
  useShownTreeFiles,
  useTreeFileList,
} from '../use-tree-files'
import {FilesTree} from './FilesTree'

function Quiet({children}: {children: string}) {
  return <p className="px-4 py-3 text-xs text-muted-foreground">{children}</p>
}

function Banner({children}: {children: ReactNode}) {
  return (
    <div className="mx-2 mb-1 flex flex-col gap-1 rounded-md bg-muted px-2 py-1.5 text-xs text-muted-foreground">
      {children}
    </div>
  )
}

interface SnapshotProps {
  treeId: string
  replyId: string
}

function EarlierTurn({
  treeId,
  replyId,
  saves,
}: SnapshotProps & {saves: boolean}) {
  const {error, run} = useCommand()

  return (
    <Banner>
      <p>These files are as they were at an earlier Turn.</p>
      {saves && (
        <Button
          variant="outline"
          size="xs"
          className="self-start"
          onClick={() =>
            void run({type: 'tree-files.save-copy', treeId, replyId})
          }
        >
          Save a copy…
        </Button>
      )}
      <Refusal error={error} />
    </Banner>
  )
}

function Snapshot({
  treeId,
  replyId,
  folderWaits,
}: SnapshotProps & {folderWaits: boolean}) {
  const list = useTreeFileList(treeId, replyId, {keepLastShown: true})
  const open = useOpenTreeFile()

  if (list.isPending) return null

  if (list.isError) return <Refusal error={list.error.message} />

  const {files, onDisk} = list.data

  return (
    <div className="flex h-full flex-col">
      {folderWaits && (
        <Banner>
          <p>
            The folder switches to this Thread once the AI finishes its Reply.
          </p>
        </Banner>
      )}
      {!onDisk && (
        <EarlierTurn
          treeId={treeId}
          replyId={replyId}
          saves={files.some(file => file.change !== 'deleted')}
        />
      )}
      {files.length === 0 ? (
        <Quiet>No files yet.</Quiet>
      ) : (
        <div className="min-h-0 flex-1">
          <FilesTree
            files={files}
            onOpen={path => open({treeId, replyId, path})}
          />
        </div>
      )}
    </div>
  )
}

interface FilesSectionProps {
  /** The open Tree's. */
  linkedFolder?: Tree['linkedFolder']
  /** Whether the AI is writing a Reply in the open Tree. */
  replyBeingWritten?: boolean
}

/**
 * With sync on, main switches the folder to the shown Thread only once the
 * Reply being written finishes, so a note explains the wait.
 */
export function FilesSection({
  linkedFolder = null,
  replyBeingWritten = false,
}: FilesSectionProps) {
  const shown = useShownTreeFiles()

  if (!shown) return <Quiet>No Tree open.</Quiet>

  if (shown.replyId === null) {
    return (
      <Quiet>
        {linkedFolder
          ? 'The folder’s files show here once you send a Prompt.'
          : 'No files yet.'}
      </Quiet>
    )
  }

  return (
    <Snapshot
      treeId={shown.treeId}
      replyId={shown.replyId}
      folderWaits={
        linkedFolder?.sync === true &&
        replyBeingWritten &&
        linkedFolder.replyId !== shown.replyId
      }
    />
  )
}
