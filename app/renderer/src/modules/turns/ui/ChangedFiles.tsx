import type {ChangedFile, Reply, ReplyPart} from '@uz/contract/turns'

import {useOpenTreeFile} from '#modules/tree-files/main'
import {
  Attachment,
  AttachmentContent,
  AttachmentDescription,
  AttachmentGroup,
  AttachmentMedia,
  AttachmentTitle,
  AttachmentTrigger,
} from '#shadcn/ui/attachment'
import {formatSize} from '@uz/contract/sizes'
import {cn} from 'cn'
import {FilePenIcon, FilePlusIcon, FileXIcon} from 'lucide-react'

import {fileName} from '../file-name'
import {notVersionedPaths} from '../not-versioned'
import {NotVersionedMark} from './NotVersionedMark'

const CHANGES = {
  created: {verb: 'Created', Icon: FilePlusIcon},
  edited: {verb: 'Edited', Icon: FilePenIcon},
  deleted: {verb: 'Deleted', Icon: FileXIcon},
}

interface ChipProps {
  file: ChangedFile
  onOpen: () => void
}

function ChangedFileChip({file: {path, change, size}, onOpen}: ChipProps) {
  const {verb, Icon} = CHANGES[change]
  const deleted = change === 'deleted'

  return (
    <Attachment
      role="group"
      aria-label={`${verb} ${path}`}
      title={path}
      size="xs"
      className={cn('min-w-0', deleted && 'opacity-60')}
    >
      <AttachmentTrigger aria-label={`Open ${path}`} onClick={onOpen} />
      <AttachmentMedia>
        <Icon />
      </AttachmentMedia>
      <AttachmentContent>
        <AttachmentTitle className={cn(deleted && 'line-through')}>
          {path.split('/').at(-1)}
        </AttachmentTitle>
        <AttachmentDescription>
          {size === null ? verb : `${verb} · ${formatSize(size)}`}
        </AttachmentDescription>
      </AttachmentContent>
    </Attachment>
  )
}

/** No Snapshot holds the file, so the chip opens nothing. */
function NotVersionedChip({path}: {path: string}) {
  return (
    <Attachment
      role="group"
      aria-label={`Not versioned ${path}`}
      title={path}
      size="xs"
      className="min-w-0"
    >
      <AttachmentMedia>
        <FilePenIcon />
      </AttachmentMedia>
      <AttachmentContent>
        <AttachmentTitle>{fileName(path)}</AttachmentTitle>
        <AttachmentDescription>
          <NotVersionedMark />
        </AttachmentDescription>
      </AttachmentContent>
    </Attachment>
  )
}

interface ChangedFilesProps {
  reply: Reply
  content: ReplyPart[]
}

export function ChangedFiles({reply, content}: ChangedFilesProps) {
  const open = useOpenTreeFile()
  const {files, treeId, id: replyId} = reply
  const notVersioned = [...new Set(content.flatMap(notVersionedPaths))]

  if (files.length === 0 && notVersioned.length === 0) return null

  return (
    <AttachmentGroup
      role="group"
      aria-label="Files changed"
      className="flex-wrap gap-1.5 overflow-visible"
    >
      {files.map(file => (
        <ChangedFileChip
          key={file.path}
          file={file}
          onOpen={() => open({treeId, replyId, path: file.path})}
        />
      ))}
      {notVersioned.map(path => (
        <NotVersionedChip key={path} path={path} />
      ))}
    </AttachmentGroup>
  )
}
