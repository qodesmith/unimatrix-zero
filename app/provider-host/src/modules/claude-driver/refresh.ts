import type {WhenIdle} from '#modules/idle/main'
import type {ClaudeSession} from './session'
import type {SignInRequest} from '@uz/contract/host'

export const REFRESH_IDLE_MS = 60 * 1000

interface Held {
  session: Promise<ClaudeSession>
  reading: number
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

  async function close(held: Held) {
    if (current === held) current = null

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

  function release(held: Held) {
    held.reading -= 1

    if (held.reading > 0) return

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
        reading: 0,
        wake: null,
        closeSoon: false,
        closed: Promise.withResolvers(),
      }
    }

    const held = current

    if (!held) return null

    held.wake?.()
    held.wake = null
    held.reading += 1

    return held
  }

  return {
    get isOpen() {
      return current !== null
    },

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
        retire(held)
        throw error
      } finally {
        release(held)
      }
    },

    /** Resolves once it has closed, after any read on it ends. */
    async closeAll() {
      const held = current

      if (!held) return

      retire(held)

      if (held.reading === 0) void close(held)

      await held.closed.promise
    },
  }
}
