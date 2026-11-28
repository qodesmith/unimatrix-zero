import type {Command} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'

type Answer = Extract<Command, {type: 'reply.answer-admin-ask'}>

export type AdminAskResult =
  | {allowed: true; password: string | null}
  | {allowed: false}

export interface AdminAskRequest {
  treeId: string
  replyId: string
  command: string
  asksPassword: boolean
  again?: boolean
  /** Aborts when the command that asked is gone, which takes its card away. */
  gone?: AbortSignal
}

interface Waiting {
  request: AdminAskRequest
  askId: string
  settle: (result: AdminAskResult) => void
}

export interface AdminAskDeps {
  publish: (event: AppEvent) => void
  newId: () => string
}

type Requested = Extract<AppEvent, {type: 'SNAPSHOT'}>['adminAsks'][number]

/** The password lives in a Waiting's closure only until `answer` hands it on. */
export function createAdminAsks({publish, newId}: AdminAskDeps) {
  const waiting = new Map<string, Waiting>()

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

    replyEnded(replyId: string) {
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
