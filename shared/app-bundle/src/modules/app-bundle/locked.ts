import {z} from 'zod'

const TRIES = 10
const WAIT_MS = 100

const LockedSchema = z.object({code: z.enum(['EPERM', 'EACCES', 'EBUSY'])})

export function isLocked(
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- whatever a file call threw: LockedSchema parses it
  error: unknown
) {
  return LockedSchema.safeParse(error).success
}

/**
 * On Windows another program, such as an antivirus, can hold a file for a
 * moment.
 */
export function onceUnlocked<T>(run: () => T): T {
  for (let tries = 1; ; tries++) {
    try {
      return run()
    } catch (error) {
      if (tries === TRIES || !isLocked(error)) throw error
    }

    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, WAIT_MS)
  }
}
