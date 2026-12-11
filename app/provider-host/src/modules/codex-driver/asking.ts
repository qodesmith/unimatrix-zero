import type {ApprovalEvent, Approvals, Asking} from '#modules/approvals/main'
import type {AppServer} from './app-server'
import type {ApprovalRequest} from './approval-wire'
import type {Item, Notification} from './wire'
import type {ReplyRequest} from '@uz/contract/host'
import type {SandboxAvailability} from '@uz/contract/providers'

import {isInWorkingCopy, isOffLimits} from '#modules/tree-folder/main'
import {z} from 'zod'

import {READ_ACTIONS, approvalAnswer} from './approval-wire'
import {isSandboxed} from './threads'
import {McpToolCallItemSchema, ToolItemSchema, pathsReached} from './wire'

export type Received =
  | Notification
  | {method: 'exited'}
  | {method: 'approval'; request: ApprovalRequest}
  | {method: 'shown'; event: ApprovalEvent}

type CommandRequest = Extract<
  ApprovalRequest,
  {method: 'item/commandExecution/requestApproval'}
>['params']

type Card = Omit<Asking, 'signal'>

type Taken = Extract<Received, {method: 'approval' | 'serverRequest/resolved'}>

interface TurnAskingOptions {
  server: Pick<AppServer, 'respond' | 'takeApprovals'>
  approvals: Approvals
  request: ReplyRequest
  threadId: string
  isSubagentThread: (threadId: string) => boolean
  push: (received: Received) => void
  sandbox: SandboxAvailability
}

const ReasonSchema = z.string().min(1)

// Codex sends the Model's `justification`, as `reason`, only with a request
// to run outside the Sandbox.
function leavesSandbox({reason}: CommandRequest) {
  return ReasonSchema.safeParse(reason).success
}

function onlyReads(params: CommandRequest) {
  const {commandActions} = params

  return (
    !leavesSandbox(params) &&
    !!commandActions?.length &&
    commandActions.every(action => READ_ACTIONS.includes(action.type))
  )
}

const SHELL_WRAPPED = /^\/(?:[^\s/]+\/)*(?:ba|da|k|z)?sh -l?c (?<script>.+)$/su

const WORD_PIECE =
  /^(?:'(?<single>[^']*)'|"(?<double>(?:[^"$\\`]|\\["$\\`])*)"|\\(?<escaped>[^\n])|(?<plain>[\w%+,./:@^-]+))/u

function shellWord(text: string) {
  let word = ''
  let rest = text

  while (rest !== '') {
    const piece = WORD_PIECE.exec(rest)

    if (!piece?.groups) return null

    const {single, double, escaped, plain} = piece.groups
    word +=
      single ?? double?.replaceAll(/\\(.)/gu, '$1') ?? escaped ?? plain ?? ''
    rest = rest.slice(piece[0].length)
  }

  return word
}

/**
 * Codex wraps a command in the user's shell; unwrapped, a grant matches
 * Claude's.
 */
export function unwrapped(command: string) {
  const script = SHELL_WRAPPED.exec(command)?.groups?.script

  return (script === undefined ? null : shellWord(script)) ?? command
}

function commandCard(
  params: CommandRequest,
  credentialsDenied: boolean
): Card | null {
  const host = params.networkApprovalContext?.host

  if (host) return {action: {kind: 'host', host, fromCommand: true}}

  if (!params.command) return null

  const command = unwrapped(params.command)

  if (!leavesSandbox(params)) return {action: {kind: 'command', command}}

  return {
    action: {
      kind: 'command',
      command,
      outsideSandbox: true,
      ...(credentialsDenied ? {credentialsDenied: true} : {}),
    },
  }
}

export function createTurnAsking({
  server,
  approvals,
  request,
  threadId,
  isSubagentThread,
  push,
  sandbox,
}: TurnAskingOptions) {
  // Under the Sandbox's profile, a command Codex runs outside still can't read
  // the folders the profile denies (ADR 0018).
  const credentialsDenied = isSandboxed(request, sandbox)
  const toolCalls = new Set<string>()
  const changedPaths = new Map<string, string[]>()
  const offLimitsChanges = new Set<string>()
  const mcpCalls = new Map<string, {server: string; tool: string}>()
  const waiting = new Map<ApprovalRequest['id'], AbortController>()
  const unansweredEdits = new Set<string>()
  const letOut = new Set<string>()

  const cards = approvals.forReply(request, event =>
    push({method: 'shown', event})
  )

  const untake =
    request.permissionMode === 'full-access'
      ? () => undefined
      : server.takeApprovals(approval => {
          const from = approval.params.threadId

          if (from !== threadId && !isSubagentThread(from)) return false

          push({method: 'approval', request: approval})

          return true
        })

  function linked(toolCallId: string) {
    return toolCalls.has(toolCallId) ? {toolCallId} : {}
  }

  // Off-limits changes are declined, not carded: once allowed, Codex writes
  // even inside a folder the profile denies (ADR 0018).
  function editCard(itemId: string): Card | null {
    if (offLimitsChanges.has(itemId)) return null

    const paths = changedPaths.get(itemId) ?? []
    const [first, ...rest] = paths

    if (first === undefined) return null

    return {
      action: {
        kind: 'edit',
        paths: [first, ...rest],
        inTreeFiles: paths.every(file =>
          isInWorkingCopy(request.workingCopy, file)
        ),
      },
      ...linked(itemId),
    }
  }

  function mcpCard(serverName: string): Card | null {
    for (const [id, call] of mcpCalls) {
      if (call.server !== serverName) continue

      mcpCalls.delete(id)

      return {
        action: {kind: 'mcp-tool', server: call.server, tool: call.tool},
        ...linked(id),
      }
    }

    return null
  }

  function cardOf(asked: ApprovalRequest): Card | null {
    switch (asked.method) {
      case 'item/commandExecution/requestApproval': {
        const card = commandCard(asked.params, credentialsDenied)

        return card && {...card, ...linked(asked.params.itemId)}
      }

      case 'item/fileChange/requestApproval':
        return editCard(asked.params.itemId)
      case 'mcpServer/elicitation/request':
        return mcpCard(asked.params.serverName)
      default:
        return null
    }
  }

  // A Subagent runs on a thread of its own, which is its id.
  function askedBy({params}: ApprovalRequest) {
    return params.threadId === threadId ? {} : {subagentId: params.threadId}
  }

  async function ask(asked: ApprovalRequest) {
    const card = cardOf(asked)

    if (!card) return false

    const dropped = new AbortController()
    waiting.set(asked.id, dropped)

    try {
      const allowed = await cards.ask({
        ...card,
        ...askedBy(asked),
        signal: dropped.signal,
      })

      return dropped.signal.aborted ? null : allowed
    } finally {
      waiting.delete(asked.id)
    }
  }

  async function answer(asked: ApprovalRequest) {
    const reads =
      asked.method === 'item/commandExecution/requestApproval' &&
      onlyReads(asked.params)

    const edit =
      asked.method === 'item/fileChange/requestApproval'
        ? asked.params.itemId
        : null

    if (edit !== null) unansweredEdits.add(edit)

    const allowed = reads || (await ask(asked))

    if (allowed === null) return

    server.respond(asked.id, approvalAnswer(asked, allowed))

    if (edit !== null) unansweredEdits.delete(edit)

    if (
      allowed &&
      asked.method === 'item/commandExecution/requestApproval' &&
      leavesSandbox(asked.params)
    ) {
      letOut.add(asked.params.itemId)
    }
  }

  function started(item: Item) {
    const tool = ToolItemSchema.safeParse(item)

    if (tool.success) {
      toolCalls.add(tool.data.id)

      if (tool.data.type === 'fileChange') {
        const {id, changes} = tool.data
        changedPaths.set(
          id,
          changes.map(change => change.path)
        )

        if (pathsReached(changes).some(file => isOffLimits(request, file))) {
          offLimitsChanges.add(id)
        }
      }
    }

    const mcp = McpToolCallItemSchema.safeParse(item)

    if (mcp.success) {
      toolCalls.add(mcp.data.id)
      mcpCalls.set(mcp.data.id, {server: mcp.data.server, tool: mcp.data.tool})
    }
  }

  return {
    /** Answers without blocking, so the turn reads on while a card waits. */
    took(received: Received): received is Taken {
      if (received.method === 'approval') {
        void answer(received.request)

        return true
      }

      if (received.method !== 'serverRequest/resolved') return false

      waiting.get(received.params.requestId)?.abort()

      return true
    },

    seen(notification: Notification) {
      if (notification.method === 'item/started') {
        started(notification.params.item)
      }

      if (notification.method === 'item/completed') {
        const mcp = McpToolCallItemSchema.safeParse(notification.params.item)

        if (mcp.success) mcpCalls.delete(mcp.data.id)
      }
    },

    /** Codex writes an edit it asked about only once it's answered. */
    unansweredEdits() {
      return [...unansweredEdits]
    },

    letOut() {
      return [...letOut]
    },

    close() {
      untake()

      for (const dropped of waiting.values()) dropped.abort()
    },
  }
}
