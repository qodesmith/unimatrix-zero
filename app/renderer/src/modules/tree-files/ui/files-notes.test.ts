import type {FolderState} from './files-notes'

import {expect, it} from 'vitest'

import {filesNotes} from './files-notes'

const SHOWN = 'reply-shown'

const SWITCHES =
  'The folder switches to this Thread once the AI finishes its Reply.'

function syncedFolder(
  replyId: string | null
): NonNullable<FolderState['linkedFolder']> {
  return {path: '/Users/sam/notes', replyId, sync: true, syncFailure: null}
}

const earlierTurn = {onDisk: false, endsThread: false}

it.each([
  ['no files', []],
  ['only files it deleted', [{change: 'deleted' as const}]],
])('offers no Save a copy… for an earlier Turn with %s', (_case, files) => {
  const folder = {linkedFolder: null, replyBeingWritten: false}

  expect(filesNotes(folder, SHOWN, {...earlierTurn, files}).notOnDisk).toEqual({
    text: 'These files are as they were at an earlier Turn.',
    saves: false,
  })
})

it('says nothing about the folder switching while an earlier Turn shows, since the folder never goes back to one', () => {
  const folder = {
    linkedFolder: syncedFolder('reply-latest'),
    replyBeingWritten: true,
  }

  expect(filesNotes(folder, SHOWN, {...earlierTurn, files: []}).sync).toEqual(
    []
  )
})

it('says a Thread swapped out of the folder still has its last Reply’s files, not an earlier Turn’s, and only that once the folder waits to switch back to it', () => {
  const swappedOut = {files: [{change: null}], onDisk: false, endsThread: true}
  const linkedFolder = syncedFolder('reply-elsewhere')

  expect(
    filesNotes({linkedFolder, replyBeingWritten: false}, SHOWN, swappedOut)
  ).toEqual({
    sync: [],
    notOnDisk: {
      text: 'This Thread’s files are as its last Reply left them. Its own folder is made again when you send a Prompt from it.',
      saves: true,
    },
  })

  expect(
    filesNotes({linkedFolder, replyBeingWritten: true}, SHOWN, swappedOut)
  ).toEqual({
    sync: [[SWITCHES]],
    notOnDisk: {
      text: 'This Thread’s files are as its last Reply left them.',
      saves: true,
    },
  })
})

it('says sync leaves a folder no Thread is in alone, naming Put this Thread in the folder, and never that the folder will switch', () => {
  const leaf = {files: [], onDisk: true, endsThread: true}
  const writing = {linkedFolder: syncedFolder(null), replyBeingWritten: true}

  expect(filesNotes(writing, SHOWN, leaf).sync).toEqual([
    [
      'The folder’s files aren’t part of any Thread, so the folder isn’t kept in sync until a Thread is in it. To put this one there, choose “Put this Thread in the folder” from the ⋮ menu above.',
    ],
  ])

  const unsynced = {
    linkedFolder: {...syncedFolder(null), sync: false},
    replyBeingWritten: true,
  }

  expect(filesNotes(unsynced, SHOWN, leaf).sync).toEqual([])
})
