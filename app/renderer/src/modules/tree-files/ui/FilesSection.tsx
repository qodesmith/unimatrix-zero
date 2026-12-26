import type {FolderState} from './files-notes'
import type {Tree} from '@uz/contract/trees'
import type {ReactNode} from 'react'

import {Refusal, useCommand} from '#modules/bridge/main'
import {Button} from '#shadcn/ui/button'

import {
  useOpenTreeFile,
  useShownTreeFiles,
  useTreeFileList,
} from '../use-tree-files'
import {filesNotes} from './files-notes'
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

function NotOnDisk({
  treeId,
  replyId,
  saves,
  children,
}: SnapshotProps & {saves: boolean; children: string}) {
  const {error, run} = useCommand()

  return (
    <Banner>
      <p>{children}</p>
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
  folder,
}: SnapshotProps & {folder: FolderState}) {
  const list = useTreeFileList(treeId, replyId, {keepLastShown: true})
  const open = useOpenTreeFile()

  if (list.isPending) return null

  if (list.isError) return <Refusal error={list.error.message} />

  const {files} = list.data
  const notes = filesNotes(folder, replyId, list.data)

  return (
    <div className="flex h-full flex-col">
      {notes.sync.map(paragraphs => (
        <Banner key={paragraphs[0]}>
          {paragraphs.map(paragraph => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </Banner>
      ))}
      {notes.notOnDisk && (
        <NotOnDisk
          treeId={treeId}
          replyId={replyId}
          saves={notes.notOnDisk.saves}
        >
          {notes.notOnDisk.text}
        </NotOnDisk>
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
  linkedFolder?: Tree['linkedFolder']
  replyBeingWritten?: boolean
}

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
      // The last list and the open folders are kept within one Tree only.
      key={shown.treeId}
      treeId={shown.treeId}
      replyId={shown.replyId}
      folder={{linkedFolder, replyBeingWritten}}
    />
  )
}
