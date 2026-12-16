import type {HostCommand, HostMessage, SignInRequest} from '@uz/contract/host'

import {randomUUID} from 'node:crypto'

export const USAGE_READ_TIMEOUT_MS = 60_000

type UsageReadFinished = Extract<HostMessage, {type: 'USAGE_READ_FINISHED'}>

interface Pending {
  requestId: string
  read: Promise<void>
  resolve: () => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

/** One host's read the user asked for, shared by every Refresh while it runs. */
export function createUsageReads(name: string) {
  let pending: Pending | null = null

  function settle(error: Error | null) {
    const settling = pending

    if (!settling) return

    pending = null
    clearTimeout(settling.timer)

    if (error) settling.reject(error)
    else settling.resolve()
  }

  return {
    async start(
      post: (command: HostCommand) => void,
      vendorProgram: SignInRequest
    ) {
      if (pending) return pending.read

      const requestId = randomUUID()
      const {promise: read, resolve, reject} = Promise.withResolvers<void>()

      const timer = setTimeout(() => {
        settle(new Error(`${name} took too long to answer.`))
      }, USAGE_READ_TIMEOUT_MS)

      pending = {requestId, read, resolve, reject, timer}
      post({type: 'usage.read', requestId, vendorProgram, asked: true})

      return read
    },

    finished({requestId, outcome}: UsageReadFinished) {
      if (pending?.requestId !== requestId) return

      settle(outcome.ok ? null : new Error(outcome.message))
    },

    fail(message: string) {
      settle(new Error(message))
    },
  }
}
