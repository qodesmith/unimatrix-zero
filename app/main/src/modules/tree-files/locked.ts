import {setTimeout as wait} from 'node:timers/promises'
import {z} from 'zod'

const TRIES = 10
const WAIT_MS = 100

const LockedSchema = z.object({code: z.enum(['EPERM', 'EACCES', 'EBUSY'])})

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- what a `catch` gives
export function isLocked(error: unknown) {
  return LockedSchema.safeParse(error).success
}

export async function onceUnlocked<T>(run: () => Promise<T> | T): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await run()
    } catch (error) {
      if (tries === TRIES || !isLocked(error)) throw error
    }

    await wait(WAIT_MS)
  }
}

export function onceUnlockedSync(run: () => void) {
  for (let tries = 1; ; tries++) {
    try {
      run()

      return
    } catch (error) {
      if (tries === TRIES || !isLocked(error)) throw error
    }

    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, WAIT_MS)
  }
}
