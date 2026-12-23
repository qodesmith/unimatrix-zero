/** Keeps an overtaken check from reporting a status over a fresher one. */
export function createMcpChecks() {
  const newest = new Map<string, symbol>()

  return {
    start(serverIds: string[]) {
      const check = Symbol('check')

      for (const id of serverIds) newest.set(id, check)

      return (serverId: string) => newest.get(serverId) === check
    },

    overtake(serverId: string) {
      newest.set(serverId, Symbol('overtaken'))
    },
  }
}
