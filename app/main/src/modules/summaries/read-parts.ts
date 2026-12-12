import type {PlannedPart} from './plan'

export const AT_ONCE = 3

export interface Reading {
  read: number
  atOnce: number
}

/**
 * Reads each part once the part above it is read, at most three at once and
 * only parts at one depth together. Rejects on the first part that fails.
 */
export async function readParts(
  parts: PlannedPart[],
  read: (part: PlannedPart, parentSummary: string | null) => Promise<string>,
  onProgress: (reading: Reading) => void
): Promise<string[]> {
  const summaries = new Map<number, string>()
  const started = new Set<number>()
  const running = new Set<number>()
  const {promise, resolve, reject} = Promise.withResolvers<string[]>()
  let failed = false

  function waiting() {
    return parts.flatMap((part, at) =>
      !started.has(at) && (part.parent === null || summaries.has(part.parent))
        ? [{part, at}]
        : []
    )
  }

  function start(part: PlannedPart, at: number) {
    started.add(at)
    running.add(at)

    void settle(part, at)
  }

  async function settle(part: PlannedPart, at: number) {
    const parentSummary =
      part.parent === null ? null : (summaries.get(part.parent) ?? null)

    try {
      const summary = await read(part, parentSummary)

      if (failed) return

      running.delete(at)
      summaries.set(at, summary)
      next()
    } catch (error) {
      failed = true
      reject(error)
    }
  }

  function next() {
    if (summaries.size === parts.length) {
      resolve(parts.map((_part, at) => summaries.get(at) ?? ''))

      return
    }

    const ready = waiting()
    const [busy] = running

    const depth =
      busy === undefined
        ? Math.min(...ready.map(({part}) => part.depth))
        : parts[busy]?.depth

    for (const {part, at} of ready) {
      if (running.size >= AT_ONCE) break

      if (part.depth === depth) start(part, at)
    }

    onProgress({read: summaries.size, atOnce: running.size})
  }

  next()

  return promise
}
