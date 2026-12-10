import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, expect, it} from 'vitest'
import {z} from 'zod'

import {configOf} from './threads'

const made: string[] = []

afterEach(() => {
  for (const folder of made.splice(0)) {
    fs.rmSync(folder, {recursive: true, force: true})
  }
})

function madeFolder() {
  const folder = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'uz-codex-threads-'))
  )

  made.push(folder)

  return folder
}

const Profile = z.object({
  permissions: z.object({
    uz: z.object({filesystem: z.record(z.string(), z.string())}),
  }),
})

it('under Supervised, writes only in a later Working copy, leaves this Tree’s other Branches readable, and denies every other Tree’s Working copies', () => {
  const root = madeFolder()
  const treesFolder = path.join(root, 'trees')
  const workingCopiesFolder = path.join(root, 'working-copies')
  const branch = path.join(workingCopiesFolder, 'own', 'b1')

  for (const folder of [
    path.join(treesFolder, 'own'),
    path.join(treesFolder, 'other'),
    path.join(workingCopiesFolder, 'own', 'b0'),
    path.join(workingCopiesFolder, 'other', 'b2'),
    branch,
  ]) {
    fs.mkdirSync(folder, {recursive: true})
  }

  const config = configOf(
    {
      compactionSettings: {auto: true, threshold: null},
      tools: DEFAULT_TREE_TOOLS,
      permissionMode: 'supervised',
      treeId: 'own',
      workingCopy: branch,
      treesFolder,
      workingCopiesFolder,
      hiddenFolders: [],
      attachmentFolders: {
        own: path.join(root, 'tree-attachments', 'own'),
        all: path.join(root, 'tree-attachments'),
      },
      mcpServers: [],
    },
    {available: true}
  )

  expect(
    Object.entries(Profile.parse(config).permissions.uz.filesystem).filter(
      ([entry]) =>
        entry.startsWith(treesFolder) || entry.startsWith(workingCopiesFolder)
    )
  ).toEqual([
    [path.join(treesFolder, 'other'), 'deny'],
    [path.join(workingCopiesFolder, 'other'), 'deny'],
    [branch, 'write'],
  ])
})
