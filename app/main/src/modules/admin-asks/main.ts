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
  /** Windows: one card at a time, since two UAC prompts look the same. */
  serial?: boolean
}

interface Waiting {
  request: AdminAskRequest
  askId: string
  settle: (result: AdminAskResult) => void
  shown: boolean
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
    }
  }

  function showNext() {
    const blocked = [...waiting.values()].some(
      ({request, shown}) => request.serial && shown
    )

    for (const entry of waiting.values()) {
      if (entry.shown) continue

      if (entry.request.serial && blocked) return

      entry.shown = true
      publish(requested(entry))

      if (entry.request.serial) return
    }
  }

  function finish(entry: Waiting, result: AdminAskResult) {
    waiting.delete(entry.askId)
    entry.settle(result)

    if (entry.shown) {
      publish({
        type: 'ADMIN_ASK_RESOLVED',
        treeId: entry.request.treeId,
        replyId: entry.request.replyId,
        askId: entry.askId,
        answer: result.allowed ? 'allowed' : 'denied',
      })
    }

    showNext()
  }

  return {
    async ask(request: AdminAskRequest): Promise<AdminAskResult> {
      return await new Promise<AdminAskResult>(resolve => {
        const askId = newId()
        waiting.set(askId, {request, askId, settle: resolve, shown: false})
        showNext()
      })
    },

    answer({treeId, replyId, askId, decision}: Answer) {
      const entry = waiting.get(askId)

      if (
        !entry?.shown ||
        entry.request.treeId !== treeId ||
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
      return waiting
        .values()
        .flatMap(entry => (entry.shown ? [requested(entry)] : []))
        .toArray()
    },
  }
}

export type AdminAsks = ReturnType<typeof createAdminAsks>
