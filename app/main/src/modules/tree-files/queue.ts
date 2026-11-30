/** One Tree's work on its store and folders, in the order it was queued. */
export function createTreeQueue() {
  const running = new Map<string, Promise<void>>()

  return {
    /** Work that fails rejects its own promise and never the next work's. */
    queue: async <T>(treeId: string, work: () => Promise<T>) => {
      const before = running.get(treeId) ?? Promise.resolve()
      const taken = before.then(work)

      const settled: Promise<void> = taken
        .then(() => undefined)
        .catch(() => undefined)
        .finally(() => {
          if (running.get(treeId) === settled) running.delete(treeId)
        })

      running.set(treeId, settled)

      return taken
    },

    /** Settles once the work queued so far has; null when none is. */
    running: (treeId: string): Promise<void> | null =>
      running.get(treeId) ?? null,
  }
}
