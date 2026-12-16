import type {WhenIdle} from '#modules/idle/main'
import type {ClaudeSession} from './session'
import type {SignInRequest} from '@uz/contract/host'

export const REFRESH_IDLE_MS = 60 * 1000

interface Held {
  session: Promise<ClaudeSession>
  reads: number
  wake: (() => void) | null
  closeSoon: boolean
  closed: PromiseWithResolvers<void>
}

interface RefreshDeps {
  open: (vendorProgram: SignInRequest) => Promise<ClaudeSession>
  whenIdle: WhenIdle
}

/**
 * The `claude` opened for a read the user asked for with no other open. It
 * closes by ending its input and waiting for `claude` to exit, so a token
 * refresh it began completes.
 */
export function createRefreshSession({open, whenIdle}: RefreshDeps) {
  let current: Held | null = null
  const unclosed = new Set<Held>()

  async function close(held: Held) {
    if (current === held) current = null

    unclosed.delete(held)

    held.wake?.()
    held.wake = null
    await held.session
      .then(async session => session.close())
      .catch(() => undefined)
    held.closed.resolve()
  }

  /** Takes no new read; closes once the reads on it end. */
  function retire(held: Held) {
    if (current === held) current = null

    held.closeSoon = true
  }

  /**
   * Takes no new read. A `claude` that opened still waits out its idle time,
   * so a token refresh it began completes.
   */
  async function fail(held: Held) {
    if (current === held) current = null

    const opened = await held.session.then(() => true).catch(() => false)

    if (!opened) held.closeSoon = true
  }

  function release(held: Held) {
    held.reads -= 1

    if (held.reads > 0) return

    if (held.closeSoon) {
      void close(held)

      return
    }

    held.wake = whenIdle(() => {
      void close(held)
    })
  }

  function claim(vendorProgram: SignInRequest, asked: boolean) {
    if (!current && asked) {
      current = {
        session: open(vendorProgram),
        reads: 0,
        wake: null,
        closeSoon: false,
        closed: Promise.withResolvers(),
      }
      unclosed.add(current)
    }

    const held = current

    if (!held) return null

    held.wake?.()
    held.wake = null
    held.reads += 1

    return held
  }

  return {
    /** Reads only on an open one, unless `asked`; resolves at once with none. */
    async read(
      vendorProgram: SignInRequest,
      asked: boolean,
      readOn: (session: ClaudeSession) => Promise<void>
    ) {
      const held = claim(vendorProgram, asked)

      if (!held) return

      try {
        await readOn(await held.session)
      } catch (error) {
        await fail(held)
        throw error
      } finally {
        release(held)
      }
    },

    /** Resolves once each has closed, after any read on it ends. */
    async closeAll() {
      const all = [...unclosed]

      for (const held of all) {
        retire(held)

        if (held.reads === 0) void close(held)
      }

      await Promise.all(all.map(async held => held.closed.promise))
    },
  }
}
