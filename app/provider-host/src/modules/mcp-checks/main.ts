/**
 * Which check of each MCP server is the newest news of it, so a check that
 * something newer overtook can't report a status over a fresher one.
 */
export function createMcpChecks() {
  const newest = new Map<string, symbol>()

  return {
    /** Overtakes every check of these servers already running. */
    start(serverIds: string[]) {
      const check = Symbol('check')

      for (const id of serverIds) newest.set(id, check)

      return (serverId: string) => newest.get(serverId) === check
    },

    /**
     * Call when anything but a check reports this server (a Reply, a sign-in, a
     * reconnect), so no check running reports over it.
     */
    overtake(serverId: string) {
      newest.set(serverId, Symbol('overtaken'))
    },
  }
}
