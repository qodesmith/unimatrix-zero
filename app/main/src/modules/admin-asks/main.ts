import type {Command} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'

type Answer = Extract<Command, {type: 'reply.answer-admin-ask'}>

export type AdminAskResult =
  | {allowed: true; password: string | null}
  | {allowed: false}

type Requested = Extract<AppEvent, {type: 'SNAPSHOT'}>['adminAsks'][number]

export type AdminAskRequest = Pick<
  Requested,
  'treeId' | 'replyId' | 'command' | 'asksPassword' | 'again'
> & {
  /** Aborts when the command that asked is gone, which takes its card away. */
  gone?: AbortSignal
}

interface Waiting {
  request: AdminAskRequest
  askId: string
  settle: (result: AdminAskResult) => void
}

/** Where a command starts, as the provider host's `admin-password` reads it. */
const STARTS = /(?:^|[;&|(){}\n])[^\S\n]*$/u

/** Where the call ends: spaces, then the end, an operator or a redirect. */
const ENDS = /^[^\S\n]*(?:$|[;&|)}\n]|\d*[<>])/u

/** Newlines stay: they start a command. */
function unquoted(command: string) {
  return command
    .replaceAll(/['"\\]/gu, '')
    .replaceAll(/[^\S\n]+/gu, ' ')
    .trim()
}

/**
 * Whether the command the user allowed runs `uz-admin` with exactly `asked`.
 * The card names `asked` with quotes of its own, so they are left out of both.
 */
function holdsCall(command: string, asked: string) {
  const text = unquoted(command)
  const call = unquoted(`uz-admin ${asked}`)

  for (
    let at = text.indexOf(call);
    at !== -1;
    at = text.indexOf(call, at + 1)
  ) {
    if (
      STARTS.test(text.slice(0, at)) &&
      ENDS.test(text.slice(at + call.length))
    ) {
      return true
    }
  }

  return false
}

interface Held {
  command: string
  password: string
  /** The command's tool call. A Subagent's card has none. */
  toolCallId: string | undefined
}

interface AdminAskDeps {
  publish: (event: AppEvent) => void
  newId: () => string
}

export function createAdminAsks({publish, newId}: AdminAskDeps) {
  const waiting = new Map<string, Waiting>()
  /** By Reply: a password given on the Approval card of a `uz-admin` command. */
  const held = new Map<string, Held>()

  /** Only for a first ask by a `uz-admin` call the allowed command holds. */
  function takeHeld({replyId, command, asksPassword, again}: AdminAskRequest) {
    const given = held.get(replyId)

    if (!given || !asksPassword || !holdsCall(given.command, command)) {
      return undefined
    }

    held.delete(replyId)

    return again ? undefined : given.password
  }

  function requested({request, askId}: Waiting): Requested {
    return {
      type: 'ADMIN_ASK_REQUESTED',
      treeId: request.treeId,
      replyId: request.replyId,
      askId,
      command: request.command,
      asksPassword: request.asksPassword,
      ...(request.again && {again: true}),
    }
  }

  function finish(entry: Waiting, result: AdminAskResult) {
    if (!waiting.delete(entry.askId)) return

    entry.settle(result)
    publish({
      type: 'ADMIN_ASK_RESOLVED',
      treeId: entry.request.treeId,
      replyId: entry.request.replyId,
      askId: entry.askId,
      answer: result.allowed ? 'allowed' : 'denied',
    })
  }

  return {
    async ask(request: AdminAskRequest): Promise<AdminAskResult> {
      const password = takeHeld(request)

      if (password !== undefined) return {allowed: true, password}

      return await new Promise<AdminAskResult>(resolve => {
        const entry = {request, askId: newId(), settle: resolve}

        waiting.set(entry.askId, entry)
        publish(requested(entry))
        request.gone?.addEventListener('abort', () => {
          finish(entry, {allowed: false})
        })
      })
    },

    answer({treeId, replyId, askId, decision}: Answer) {
      const entry = waiting.get(askId)

      if (
        entry?.request.treeId !== treeId ||
        entry.request.replyId !== replyId
      ) {
        return false
      }

      finish(
        entry,
        decision.answer === 'allow'
          ? {allowed: true, password: decision.password}
          : {allowed: false}
      )

      return true
    },

    /**
     * Held until that command's `uz-admin` asks, which is longer than a
     * password typed on the Admin card is (ADR 0029).
     */
    hold(replyId: string, given: Held) {
      held.set(replyId, given)
    },

    /**
     * The held password goes once its command ends. With no tool call to tell
     * that command by, any of the Reply's ending drops it.
     */
    commandEnded(replyId: string, toolCallId: string | undefined) {
      const given = held.get(replyId)

      if (given?.toolCallId === undefined || given.toolCallId === toolCallId) {
        held.delete(replyId)
      }
    },

    replyEnded(replyId: string) {
      held.delete(replyId)

      for (const entry of waiting.values()) {
        if (entry.request.replyId === replyId) finish(entry, {allowed: false})
      }
    },

    waiting(): Requested[] {
      return waiting.values().map(requested).toArray()
    },
  }
}

export type AdminAsks = ReturnType<typeof createAdminAsks>
