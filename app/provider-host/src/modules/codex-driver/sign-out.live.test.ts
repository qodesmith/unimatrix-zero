/**
 * Needs the pinned Codex; signs out only a scratch `CODEX_HOME` with made-up
 * tokens.
 */
import type {SignInRequest} from '@uz/contract/host'

import {heldIdle} from '#modules/test-idle/main'
import {fakeStore} from '#modules/test-store/main'
import {withEmptyHome} from '#modules/test-user-home/main'
import {once} from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {describe, expect, it} from 'vitest'

import {createCodexDriver, spawnCodex} from './main'

const folder = process.env.UZ_LIVE_CODEX_PROGRAM

function base64Url(json: string) {
  return Buffer.from(json).toString('base64url')
}

/** Never a copy of a real one: signing out revokes its refresh token. */
function madeUpAuth() {
  const claims = {
    email: 'nobody@example.com',
    'https://api.openai.com/auth': {
      chatgpt_account_id: 'made-up-account',
      chatgpt_plan_type: 'plus',
    },
  }

  return {
    auth_mode: 'chatgpt',
    OPENAI_API_KEY: null,
    tokens: {
      id_token: `${base64Url('{"alg":"none"}')}.${base64Url(JSON.stringify(claims))}.made-up`,
      access_token: 'made-up-access-token',
      refresh_token: 'made-up-refresh-token',
      account_id: 'made-up-account',
    },
    last_refresh: new Date().toISOString(),
  }
}

describe.skipIf(!folder)('a live Codex with a made-up sign-in', () => {
  it('[dep:codex-account-logout] signs out on an app-server of its own, deleting CODEX_HOME/auth.json, and the app-server exits', async () => {
    if (!folder) return

    const home = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'uz-live-codex-'))
    )

    const auth = path.join(home, 'auth.json')
    fs.writeFileSync(auth, JSON.stringify(madeUpAuth()), {mode: 0o600})
    const exits: Promise<unknown>[] = []

    const driver = createCodexDriver({
      store: fakeStore().client,
      spawn: (command, options) => {
        const child = spawnCodex(command, options)
        exits.push(once(child, 'exit').catch(() => undefined))

        return child
      },
      env: withEmptyHome(),
      whenIdle: heldIdle().whenIdle,
    })

    const vendorProgram: SignInRequest = {
      program: {
        path: folder,
        build: {
          url: 'https://example.com/codex.tar.gz',
          sha256: '0'.repeat(64),
          size: 1,
          archive: {format: 'tar.gz', entrypoint: 'bin/codex-app-server'},
        },
      },
      configDir: home,
    }

    try {
      await driver.signOut(vendorProgram)
      await Promise.all(exits)

      expect(exits).toHaveLength(1)
      expect(fs.existsSync(auth)).toBe(false)
    } finally {
      fs.rmSync(home, {recursive: true, force: true})
    }
  }, 60_000)
})
