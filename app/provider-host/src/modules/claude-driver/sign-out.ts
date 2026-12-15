import type {ClaudeCommand} from './login'
import type {SignInRequest} from '@uz/contract/host'

import {claudeEnvironment} from './environment'

interface ClaudeSignOutDeps {
  closeSessions: () => Promise<void>
  hostEnv: (vendorProgram: SignInRequest) => Promise<NodeJS.ProcessEnv>
  logOut: (command: ClaudeCommand, env: Record<string, string>) => Promise<void>
}

/** A warm `claude` keeps its token in memory, so each idle one closes first. */
export function createClaudeSignOut(deps: ClaudeSignOutDeps) {
  return async (vendorProgram: SignInRequest) => {
    const {program, configDir} = vendorProgram

    if (!program) throw new Error('The manifest names no Claude program.')

    await deps.closeSessions()
    await deps.logOut(
      {command: program.path, args: []},
      claudeEnvironment(await deps.hostEnv(vendorProgram), configDir)
    )
  }
}
