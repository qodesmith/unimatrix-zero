import type {OpenAppServer} from './app-server'
import type {SignInRequest} from '@uz/contract/host'

interface CodexSignOutDeps {
  closeAppServers: () => Promise<void>
  open: OpenAppServer
}

export function createCodexSignOut({closeAppServers, open}: CodexSignOutDeps) {
  return async (vendorProgram: SignInRequest) => {
    await closeAppServers()
    const server = await open(vendorProgram)

    try {
      await server.request('account/logout', undefined)
    } finally {
      await server.close()
    }
  }
}
