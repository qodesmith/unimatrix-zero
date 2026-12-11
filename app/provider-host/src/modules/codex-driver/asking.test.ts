import type {ApprovalRequest} from './approval-wire'
import type {Received} from './asking'
import type {ApprovalGrant} from '@uz/contract/permissions'
import type {SandboxAvailability} from '@uz/contract/providers'
import type {ApprovalAnswer} from '@uz/contract/turns'

import {createApprovals} from '#modules/approvals/main'
import {ReplyRequestSchema} from '@uz/contract/host'
import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'
import {expect, it} from 'vitest'

import {createTurnAsking} from './asking'

const THREAD = 'thread-1'

const WRAPPED = "/bin/zsh -lc 'touch made.txt'"

const OUTSIDE_GRANT: ApprovalGrant = {
  kind: 'command',
  command: 'touch made.txt',
  outsideSandbox: true,
}

const REASON = 'Do you want to run this outside the Sandbox?'

type CommandParams = Extract<
  ApprovalRequest,
  {method: 'item/commandExecution/requestApproval'}
>['params']

function setUp(
  grants: ApprovalGrant[] = [],
  sandbox: SandboxAvailability = {available: false, reason: 'blocked'}
) {
  const responses: unknown[] = []
  const shown: Extract<Received, {method: 'shown'}>['event'][] = []
  const taking: ((request: ApprovalRequest) => boolean)[] = []
  const approvals = createApprovals()
  let nextId = 0

  const asking = createTurnAsking({
    server: {
      respond: (id, result) => responses.push({id, result}),
      takeApprovals(listener) {
        taking.push(listener)

        return () => true
      },
    },
    approvals,
    sandbox,
    request: ReplyRequestSchema.parse({
      treeId: '01a16096-00ad-7d3b-8205-6b76ddc26ce0',
      replyId: '01a16096-00ad-7d3b-8205-6b76ddc26ce1',
      model: 'gpt-5',
      systemPrompt: '',
      prompt: {
        text: 'hi',
        attachments: [],
        messageId: '01a16096-00ad-7d3b-8205-6b76ddc26ce2',
      },
      vendorProgram: {program: null, configDir: '/config'},
      workingCopy: '/trees/one',
      session: null,
      thread: [],
      subagentIds: [],
      compactionSettings: {auto: true, threshold: null},
      systemPromptChanged: false,
      tools: DEFAULT_TREE_TOOLS,
      permissionMode: 'supervised',
      hiddenFolders: ['/app/data'],
      treesFolder: '/trees',
      workingCopiesFolder: '/working-copies',
      attachmentFolders: {
        own: '/tree-attachments/own',
        all: '/tree-attachments',
      },
      mcpServers: [],
      skills: [],
      skillRoots: [],
      grants,
    }),
    threadId: THREAD,
    isSubagentThread: () => false,
    push(received) {
      if (received.method === 'shown') shown.push(received.event)
      else asking.took(received)
    },
  })

  return {
    responses,
    command(params: Partial<CommandParams>) {
      nextId += 1

      const request: ApprovalRequest = {
        id: nextId,
        method: 'item/commandExecution/requestApproval',
        params: {
          threadId: THREAD,
          turnId: 'turn-1',
          itemId: `item-${nextId}`,
          command: WRAPPED,
          ...params,
        },
      }

      for (const take of taking) take(request)

      return nextId
    },
    edit(changes: {path: string; movedTo?: string}[]) {
      nextId += 1
      const itemId = `item-${nextId}`

      asking.seen({
        method: 'item/started',
        params: {
          threadId: THREAD,
          turnId: 'turn-1',
          item: {
            type: 'fileChange',
            id: itemId,
            status: 'inProgress',
            changes: changes.map(({path, movedTo}) => ({
              path,
              kind: movedTo
                ? {type: 'update', move_path: movedTo}
                : {type: 'add'},
              diff: '',
            })),
          },
        },
      })

      const request: ApprovalRequest = {
        id: nextId,
        method: 'item/fileChange/requestApproval',
        params: {threadId: THREAD, turnId: 'turn-1', itemId},
      }

      for (const take of taking) take(request)

      return nextId
    },
    unansweredEdits: () => asking.unansweredEdits(),
    letOut: () => asking.letOut(),
    answerCard(at: number, answer: ApprovalAnswer) {
      const asked = shown.filter(event => event.type === 'APPROVAL_REQUESTED')
      const card = asked[at]

      if (!card) throw new Error(`No card ${at} to answer.`)

      approvals.answer(card.approvalId, answer)
    },
    cards: () =>
      shown.flatMap(event =>
        event.type === 'APPROVAL_REQUESTED' ? [event.action] : []
      ),
  }
}

it('shows a command that asks to leave the Sandbox as the outside form, without its shell', () => {
  const codex = setUp()

  codex.command({})
  codex.command({reason: ''})
  codex.command({reason: REASON})

  expect(codex.cards()).toEqual([
    {kind: 'command', command: 'touch made.txt'},
    {kind: 'command', command: 'touch made.txt'},
    {kind: 'command', command: 'touch made.txt', outsideSandbox: true},
  ])
})

it('keeps a host request a host card, whatever its reason', () => {
  const codex = setUp()

  codex.command({
    reason: REASON,
    networkApprovalContext: {host: 'example.com'},
  })

  expect(codex.cards()).toEqual([
    {kind: 'host', host: 'example.com', fromCommand: true},
  ])
})

it('marks a command outside the Sandbox as still kept from the credential folders where the Sandbox’s profile denies them', () => {
  const inside = setUp([], {available: true})
  const without = setUp([], {available: false, reason: 'blocked'})

  inside.command({reason: REASON})
  without.command({reason: REASON})

  expect(inside.cards()).toEqual([{...OUTSIDE_GRANT, credentialsDenied: true}])
  expect(without.cards()).toEqual([OUTSIDE_GRANT])
})

it('runs a read with no card, but asks before one that would leave the Sandbox', async () => {
  const codex = setUp()

  const read = {
    command: '/bin/zsh -lc ls',
    commandActions: [{type: 'listFiles'}],
  }

  const id = codex.command(read)

  await expect
    .poll(() => codex.responses)
    .toEqual([{id, result: {decision: 'accept'}}])
  expect(codex.cards()).toEqual([])

  codex.command({...read, reason: REASON})

  expect(codex.cards()).toEqual([
    {kind: 'command', command: 'ls', outsideSandbox: true},
  ])
})

it('declines with no card a change to another Tree’s files, another Branch’s, an app folder or an attachment, this Tree’s own too, a move into one and a change that also reaches one, and asks about one in this Tree or elsewhere outside it', async () => {
  const codex = setUp()

  const declined = [
    codex.edit([{path: '/trees/two/a.txt'}]),
    codex.edit([
      {path: '/working-copies/01a16096-00ad-7d3b-8205-6b76ddc26ce0/b1/a.txt'},
    ]),
    codex.edit([{path: '/working-copies/two/b2/a.txt'}]),
    codex.edit([{path: '/app/data/backups/a.sqlite'}]),
    codex.edit([{path: '/tree-attachments/own/sha/memo.txt'}]),
    codex.edit([{path: '/tree-attachments/two/sha/memo.txt'}]),
    codex.edit([{path: '/trees/one/a.txt', movedTo: '/trees/two/a.txt'}]),
    codex.edit([{path: '/trees/one/a.txt'}, {path: '/trees/two/b.txt'}]),
  ]

  await expect
    .poll(() => codex.responses)
    .toEqual(declined.map(id => ({id, result: {decision: 'decline'}})))

  codex.edit([{path: '/trees/one/a.txt'}])
  codex.edit([{path: '/elsewhere/notes.txt'}])

  expect(codex.cards()).toEqual([
    {kind: 'edit', paths: ['/trees/one/a.txt'], inTreeFiles: true},
    {kind: 'edit', paths: ['/elsewhere/notes.txt'], inTreeFiles: false},
  ])
})

it('names an edit as unanswered while its card waits, and no longer once it is answered', async () => {
  const waiting = setUp()
  const granted = setUp([{kind: 'edits-in-tree'}])

  waiting.edit([{path: '/trees/one/notes.txt'}])
  const id = granted.edit([{path: '/trees/one/notes.txt'}])

  await expect
    .poll(() => granted.responses)
    .toEqual([{id, result: {decision: 'accept'}}])
  expect(granted.unansweredEdits()).toEqual([])
  expect(waiting.unansweredEdits()).toEqual([`item-${id}`])
})

it('names a command it let out of the Sandbox by a grant or on its card, and not one it kept inside or one denied', async () => {
  const granted = setUp([OUTSIDE_GRANT])
  const carded = setUp()

  const outside = granted.command({reason: REASON})
  granted.command({
    command: '/bin/zsh -lc ls',
    commandActions: [{type: 'listFiles'}],
  })

  const allowed = carded.command({reason: REASON})
  carded.command({reason: REASON})
  carded.answerCard(0, 'allow-once')
  carded.answerCard(1, 'deny')

  await expect.poll(() => granted.responses).toHaveLength(2)
  await expect.poll(() => carded.responses).toHaveLength(2)
  expect(granted.letOut()).toEqual([`item-${outside}`])
  expect(carded.letOut()).toEqual([`item-${allowed}`])
})
