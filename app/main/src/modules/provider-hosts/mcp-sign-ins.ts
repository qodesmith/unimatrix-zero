import type {
  HostCommand,
  McpSignInFinished,
  McpSignInRequest,
} from '@uz/contract/host'

import {randomUUID} from 'node:crypto'

interface PendingSignIn {
  serverId: string
  resolve: () => void
  reject: (error: Error) => void
  openPage: (url: string) => void
}

/** A host's MCP sign-ins waiting for it: each waits for the user, untimed. */
export function createMcpSignIns() {
  const pending = new Map<string, PendingSignIn>()

  return {
    async start(
      post: (command: HostCommand) => void,
      request: McpSignInRequest,
      openPage: (url: string) => void
    ) {
      const requestId = randomUUID()

      return new Promise<void>((resolve, reject) => {
        pending.set(requestId, {
          serverId: request.server.id,
          resolve,
          reject,
          openPage,
        })
        post({type: 'mcp.sign-in', requestId, request})
      })
    },

    /** The host ends each of the server's sign-ins, which then finish failed. */
    cancel(post: (command: HostCommand) => void, serverId: string) {
      for (const [requestId, signIn] of pending) {
        if (signIn.serverId === serverId) {
          post({type: 'mcp.sign-in-cancel', requestId})
        }
      }
    },

    pageOpened(requestId: string, url: string) {
      pending.get(requestId)?.openPage(url)
    },

    finished({requestId, outcome}: McpSignInFinished) {
      const signIn = pending.get(requestId)

      if (!signIn) return

      pending.delete(requestId)

      if (outcome.ok) signIn.resolve()
      else signIn.reject(new Error(outcome.message))
    },

    failAll(message: string) {
      for (const signIn of pending.values()) signIn.reject(new Error(message))

      pending.clear()
    },
  }
}
