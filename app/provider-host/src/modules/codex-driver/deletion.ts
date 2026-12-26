import type {AppServer} from './app-server'

const STILL_FORKED = /forked history still references it/

async function deleted(server: Pick<AppServer, 'request'>, threadId: string) {
  try {
    await server.request('thread/delete', {threadId})

    return true
  } catch (error) {
    return !(error instanceof Error && STILL_FORKED.test(error.message))
  }
}

export async function deleteThreads(
  server: Pick<AppServer, 'request'>,
  threadIds: string[]
) {
  let left = threadIds

  for (;;) {
    const refused: string[] = []

    for (const threadId of left) {
      if (!(await deleted(server, threadId))) refused.push(threadId)
    }

    if (refused.length === 0 || refused.length === left.length) return

    left = refused
  }
}
