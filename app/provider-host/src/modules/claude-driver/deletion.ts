import type {ProviderDriver} from '@uz/contract/host'

import {deleteSession} from '@anthropic-ai/claude-agent-sdk'
import os from 'node:os'
import path from 'node:path'

type DeleteRequest = Parameters<ProviderDriver['deleteSessions']>[0]

interface SessionDeletionDeps {
  remove?: (sessionId: string) => Promise<void>
  env?: NodeJS.ProcessEnv
  home?: string
}

/**
 * The SDK's `deleteSession` takes no config folder: it reads the host's
 * `CLAUDE_CONFIG_DIR`, falling back to the user's own `~/.claude`.
 */
export function createSessionDeletion({
  remove = deleteSession,
  env = process.env,
  home = os.homedir(),
}: SessionDeletionDeps = {}) {
  let queue: Promise<unknown> = Promise.resolve()

  function isOwnFolder(configDir: string) {
    return (
      path.isAbsolute(configDir) &&
      path.resolve(configDir) !== path.resolve(home, '.claude')
    )
  }

  // The SDK may read the variable at any point, so it stays set until every
  // deletion settles, one request at a time.
  async function deleteIn({sessionIds, vendorProgram}: DeleteRequest) {
    const {configDir} = vendorProgram

    if (!isOwnFolder(configDir)) return

    const hostFolder = env.CLAUDE_CONFIG_DIR
    env.CLAUDE_CONFIG_DIR = configDir

    try {
      for (const sessionId of sessionIds) {
        await remove(sessionId).catch(() => undefined)
      }
    } finally {
      if (hostFolder === undefined) delete env.CLAUDE_CONFIG_DIR
      else env.CLAUDE_CONFIG_DIR = hostFolder
    }
  }

  return async function deleteSessions(request: DeleteRequest) {
    const deleting = queue.then(async () => deleteIn(request))
    queue = deleting.catch(() => undefined)

    return deleting
  }
}
