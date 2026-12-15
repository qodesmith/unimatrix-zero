import type {HostCommand, SignOutFinished} from '@uz/contract/host'

/** Longer than the host's own, so its words reach the user first. */
export const SIGN_OUT_TIMEOUT_MS = 60_000

interface Pending {
  resolve: () => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

/** One host's sign-out, waiting for its answer. */
export function createSignOuts(name: string) {
  let pending: Pending | null = null

  return {
    async start(post: (command: HostCommand) => void, command: HostCommand) {
      if (pending) throw new Error(`${name} is already signing out.`)

      return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending = null
          reject(new Error(`${name} took too long to sign out.`))
        }, SIGN_OUT_TIMEOUT_MS)

        pending = {resolve, reject, timer}
        post(command)
      })
    },

    finished({outcome}: SignOutFinished) {
      const settling = pending

      if (!settling) return

      pending = null
      clearTimeout(settling.timer)

      if (outcome.ok) settling.resolve()
      else settling.reject(new Error(outcome.message))
    },

    fail(message: string) {
      if (!pending) return

      clearTimeout(pending.timer)
      pending.reject(new Error(message))
      pending = null
    },
  }
}
