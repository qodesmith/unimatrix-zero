import type {Database} from '#modules/database/main'
import type {TreeFiles} from '#modules/tree-files/main'
import type {Turns} from '#modules/turns/main'
import type {HostCommand} from '@uz/contract/host'
import type {ModelChoice} from '@uz/contract/providers'
import type {Prompt} from '@uz/contract/turns'

import {openDatabase, schema} from '#modules/database/main'
import {removeWritable} from '#modules/test-archives/main'
import {createTreeFiles} from '#modules/tree-files/main'
import {createTrees} from '#modules/trees/main'
import {createTurns} from '#modules/turns/main'
import {fromPartial} from '@total-typescript/shoehorn'
import {GIB, MIB} from '@uz/contract/sizes'
import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, expect, inject, it} from 'vitest'

import {handlers} from './handlers'

const migrationsFolder = path.resolve(import.meta.dirname, '../../../drizzle')

let db: Database
let root: string
let userData: string
let free: number
let freeAsked: string[]
let whileChecking: () => void
let hostCommands: HostCommand[]
let snapshots: Promise<void>[]
let treeFiles: TreeFiles
let turns: Turns
let treeId: string

beforeEach(() => {
  root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'uz-handlers-'))
  )
  userData = path.join(root, 'user-data')
  fs.mkdirSync(userData)
  db = openDatabase({file: ':memory:', migrationsFolder})
  free = 100 * GIB
  freeAsked = []
  whileChecking = () => undefined
  hostCommands = []
  snapshots = []

  treeFiles = createTreeFiles({
    db,
    userData,
    tempDir: path.join(userData, 'file-copies'),
    desktop: fromPartial({platform: process.platform}),
    publish: () => undefined,
    onFailure: error => {
      throw error
    },
    gitProgram: () => inject('gitProgram'),
    onWaitingForGit: () => undefined,
    freeSpace: async folder => {
      freeAsked.push(folder)
      whileChecking()

      return free
    },
  })

  turns = createTurns({
    db,
    publish: () => undefined,
    hosts: {
      ready: () => true,
      signedOut: () => false,
      wontStart: () => false,
      send: (_provider, command) => {
        hostCommands.push(command)
      },
    },
    vendorProgramFor: () => ({program: null, configDir: '/config'}),
    workingCopyFor: treeFiles.claimWorkingCopy,
    onRepliesDeleted: treeFiles.repliesDeleted,
    compactionSettingsFor: () => ({auto: true, threshold: null}),
    permissionMode: () => 'full-access',
    platform: 'darwin',
    sandboxFolders: {
      hiddenFolders: [],
      treesFolder: '/trees',
      workingCopiesFolder: '/working-copies',
    },
    listedModels: () => [],
    attachmentDirs: {
      store: path.join(userData, 'attachments'),
      links: path.join(userData, 'tree-attachments'),
    },
    now: () => new Date(),
    onTurnsChanged: () => undefined,
    onReplyFinished: finished =>
      snapshots.push(treeFiles.replyFinished(finished)),
    toolLibrariesFor: () => ({skills: [], skillRoots: [], mcpServers: []}),
  })

  treeId = createTrees(db).create(new Date(), '', DEFAULT_TREE_TOOLS).id
})

afterEach(async () => {
  await Promise.all(snapshots)
  await treeFiles.withChangedFiles(treeId, [])
  treeFiles.stopWatching()
  removeWritable(root)
})

function deps() {
  return fromPartial<Parameters<(typeof handlers)['prompt.send']>[1]>({
    trees: createTrees(db),
    turns,
    treeFiles,
    attachments: {withMissingCopies: async (prompts: Prompt[]) => prompts},
  })
}

async function send(parentReplyId: string | null) {
  const sent = await handlers['prompt.send'](
    {
      type: 'prompt.send',
      treeId,
      parentReplyId,
      text: 'Hi',
      model: {provider: 'claude', model: 'fake'},
    },
    deps()
  )

  return sent.reply.id
}

async function retry(replyId: string, model?: ModelChoice) {
  return handlers['reply.retry'](
    {type: 'reply.retry', treeId, replyId, model},
    deps()
  )
}

function startOf(replyId: string) {
  const command = hostCommands.findLast(
    sent => sent.type === 'reply.start' && sent.request.replyId === replyId
  )

  return command?.type === 'reply.start' ? command.request : null
}

async function folderOf(replyId: string) {
  await expect.poll(() => startOf(replyId)).not.toBeNull()

  return startOf(replyId)?.workingCopy ?? ''
}

async function finish(
  replyId: string,
  status: 'complete' | 'failed' = 'complete'
) {
  turns.hostEvent('claude', {type: 'RUN_FINISHED', status, treeId, replyId})
  await Promise.all(snapshots)
}

function treeNow() {
  return {
    turns: turns.list(treeId),
    workingCopies: db.select().from(schema.workingCopies).all(),
    folders: fs
      .readdirSync(userData, {recursive: true, encoding: 'utf8'})
      .toSorted((a, b) => a.localeCompare(b)),
    started: hostCommands.length,
  }
}

it('refuses the first Prompt of a Tree while 1 GiB isn’t free, saying so, and adds nothing to the Tree', async () => {
  free = 800 * MIB
  const before = treeNow()

  await expect(send(null)).rejects.toThrow(
    'Sending this Prompt needs 1 GiB free, and only 800 MiB is free. Free up space, then send it again.'
  )
  expect(treeNow()).toEqual(before)
  expect(freeAsked).toEqual([userData])

  free = GIB

  expect(await folderOf(await send(null))).toBe(
    path.join(userData, 'trees', treeId)
  )
})

it('refuses a Branch whose new Working copy needs its Snapshot and 1 GiB more free, and adds nothing to the Tree', async () => {
  const plan = 'A plan'
  const first = await send(null)
  fs.writeFileSync(path.join(await folderOf(first), 'plan.md'), plan)
  await finish(first)
  await finish(await send(first))
  free = GIB + plan.length - 1
  const before = treeNow()

  await expect(send(first)).rejects.toThrow('Sending this Prompt needs')
  expect(treeNow()).toEqual(before)

  free = GIB + plan.length
  const fork = await send(first)

  expect(
    fs.readFileSync(path.join(await folderOf(fork), 'plan.md'), 'utf8')
  ).toBe(plan)
})

it('sends on in a Working copy it reuses without asking what is free', async () => {
  const first = await send(null)
  await finish(first)
  free = 0
  freeAsked = []

  await finish(await send(first))

  expect(freeAsked).toEqual([])
})

it('sends in the Working copy of a Reply that failed while the free space was checked, which it replaces', async () => {
  const first = await send(null)
  await finish(first)
  const failing = await send(first)
  const folder = await folderOf(failing)
  whileChecking = () => {
    turns.hostEvent('claude', {
      type: 'RUN_FINISHED',
      status: 'failed',
      treeId,
      replyId: failing,
    })
  }

  const replacing = await send(first)

  expect(turns.list(treeId).replies.map(({id}) => id)).toEqual([
    first,
    replacing,
  ])
  expect(await folderOf(replacing)).toBe(folder)
})

it('refuses a Retry that must fill a new Working copy while 1 GiB isn’t free, saying so, and leaves the Reply failed', async () => {
  const folder = path.join(root, 'linked')
  fs.mkdirSync(folder)
  fs.writeFileSync(path.join(folder, 'notes.txt'), 'The user’s')
  await treeFiles.workInFolder({treeId, replyId: null, folder})
  const failed = await send(null)
  await finish(failed, 'failed')
  await treeFiles.stopWorkingInFolder(treeId)
  free = 800 * MIB
  const before = treeNow()

  await expect(retry(failed)).rejects.toThrow(
    'Retrying this Reply needs 1 GiB free, and only 800 MiB is free. Free up space, then Retry.'
  )
  expect(treeNow()).toEqual(before)

  free = 100 * GIB
  await retry(failed)

  await expect
    .poll(() => path.dirname(startOf(failed)?.workingCopy ?? ''))
    .toBe(path.join(userData, 'working-copies', treeId))
})

it('runs a Retry with on its Model', async () => {
  const failed = await send(null)
  await finish(failed, 'failed')

  const {reply} = await retry(failed, {provider: 'chatgpt', model: 'gpt-6-sol'})

  expect(reply).toMatchObject({provider: 'chatgpt', model: 'gpt-6-sol'})
})

it('says a deleted Reply is gone, not that space is short, when a send answers it on a critical disk', async () => {
  const first = await send(null)
  await finish(first)
  const [prompt] = turns.list(treeId).prompts
  turns.deletePrompt(treeId, prompt?.id ?? '')
  free = 800 * MIB

  await expect(send(first)).rejects.toThrow('That Reply no longer exists.')
})
