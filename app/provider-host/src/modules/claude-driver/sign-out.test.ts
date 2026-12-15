import {expect, it} from 'vitest'

import {createClaudeSignOut} from './sign-out'

const vendorProgram = {
  program: {
    path: '/data/vendor/claude/2.1.307/claude',
    build: {
      url: 'https://downloads.claude.ai/claude-code-releases/2.1.307/darwin-arm64/claude',
      sha256: 'a'.repeat(64),
      size: 1000,
    },
  },
  configDir: '/data/providers/claude',
}

it('signs out of the app’s config folder, never the user’s own, once the warm sessions have closed', async () => {
  const steps: string[] = []

  const signOut = createClaudeSignOut({
    closeSessions: async () => {
      steps.push('closing')
      // A `claude` takes a while to exit once its input ends.
      await new Promise(resolve => {
        setTimeout(resolve, 0)
      })
      steps.push('closed')
    },
    hostEnv: async () => ({PATH: '/usr/bin', CLAUDE_CONFIG_DIR: '/home/sam'}),
    logOut: async ({command}, env) => {
      steps.push(
        `${command} logs out of ${env.CLAUDE_CONFIG_DIR} and ${env.CLAUDE_SECURESTORAGE_CONFIG_DIR}`
      )
    },
  })

  await signOut(vendorProgram)

  expect(steps).toEqual([
    'closing',
    'closed',
    '/data/vendor/claude/2.1.307/claude logs out of /data/providers/claude and /data/providers/claude',
  ])
})
