/**
 * Needs the pinned `claude`; signs out only a scratch config folder with a
 * made-up sign-in.
 */
import {fakeStore} from '#modules/test-store/main'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {describe, expect, it} from 'vitest'
import {z} from 'zod'

import {createClaudeDriver} from './main'

const program = process.env.UZ_LIVE_CLAUDE_PROGRAM ?? ''

const onMac = process.platform === 'darwin'

const SECURITY = '/usr/bin/security'

/** `claude` names its Keychain item after a hash of the config folder. */
function keychainItemOf(folder: string) {
  return `Claude Code-credentials-${createHash('sha256').update(folder).digest('hex').slice(0, 8)}`
}

const CredentialsSchema = z.looseObject({claudeAiOauth: z.unknown().optional()})

const ConfigSchema = z.looseObject({oauthAccount: z.unknown().optional()})

/** Never a copy of a real one: signing out revokes its refresh token. */
const MADE_UP_CREDENTIALS = JSON.stringify({
  claudeAiOauth: {
    accessToken: 'sk-ant-oat01-made-up',
    refreshToken: 'sk-ant-ort01-made-up',
    expiresAt: Date.now() + 3_600_000,
    scopes: ['user:inference', 'user:profile'],
    subscriptionType: 'max',
  },
})

const MADE_UP_ACCOUNT = {
  accountUuid: '00000000-0000-4000-8000-000000000000',
  emailAddress: 'nobody@example.com',
  organizationUuid: '00000000-0000-4000-8000-000000000001',
}

function holdMadeUpSignIn(configDir: string) {
  if (onMac) {
    const added = spawnSync(SECURITY, [
      'add-generic-password',
      '-U',
      '-a',
      os.userInfo().username,
      '-s',
      keychainItemOf(configDir),
      '-w',
      MADE_UP_CREDENTIALS,
    ])

    if (added.status !== 0) throw new Error('The Keychain refused the item.')
  } else {
    fs.writeFileSync(
      path.join(configDir, '.credentials.json'),
      MADE_UP_CREDENTIALS,
      {mode: 0o600}
    )
  }

  fs.writeFileSync(
    path.join(configDir, '.claude.json'),
    JSON.stringify({oauthAccount: MADE_UP_ACCOUNT})
  )
}

function readJson(file: string) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}
}

function signInHeld(configDir: string) {
  const credentials = onMac
    ? spawnSync(SECURITY, [
        'find-generic-password',
        '-s',
        keychainItemOf(configDir),
      ]).status === 0
    : CredentialsSchema.safeParse(
        readJson(path.join(configDir, '.credentials.json'))
      ).data?.claudeAiOauth !== undefined

  const account =
    ConfigSchema.parse(readJson(path.join(configDir, '.claude.json')))
      .oauthAccount !== undefined

  return {credentials, account}
}

describe.skipIf(!program)('a live Claude with a made-up sign-in', () => {
  it('[dep:claude-auth-logout] signs out of a config folder, removing its credentials and its account, and signs out again with none', async () => {
    const configDir = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'uz-live-claude-'))
    )

    const driver = createClaudeDriver({store: fakeStore().client})

    const vendorProgram = {
      program: {
        path: program,
        build: {url: 'https://x.test/', sha256: '', size: 0},
      },
      configDir,
    }

    try {
      holdMadeUpSignIn(configDir)
      expect(signInHeld(configDir)).toEqual({credentials: true, account: true})

      await driver.signOut(vendorProgram)

      expect(signInHeld(configDir)).toEqual({
        credentials: false,
        account: false,
      })

      await driver.signOut(vendorProgram)
    } finally {
      if (onMac) {
        spawnSync(SECURITY, [
          'delete-generic-password',
          '-s',
          keychainItemOf(configDir),
        ])
      }

      fs.rmSync(configDir, {recursive: true, force: true})
    }
  }, 60_000)
})
