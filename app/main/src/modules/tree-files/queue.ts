/** One Tree's work on its store and folders, in the order it was queued. */
export function createTreeQueue() {
  const running = new Map<string, Promise<void>>()

  return {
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

    running: (treeId: string): Promise<void> | null =>
      running.get(treeId) ?? null,
  }
}
