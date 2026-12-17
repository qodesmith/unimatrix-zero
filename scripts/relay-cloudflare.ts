import path from 'node:path'
import {z} from 'zod'

import {BITWARDEN_ITEMS, fromBitwarden} from './relay-bitwarden.ts'
import {hasSecret, pkcs8Of} from './relay-deploy-checks.ts'
import {relayFolder, run, stop, wrangler} from './relay-run.ts'

export const KEY_SECRET = 'GITHUB_APP_PRIVATE_KEY'

const ConfigSchema = z.looseObject({
  name: z.string(),
  account_id: z.string().regex(/^[\da-f]{32}$/),
})

export async function relayConfig() {
  return ConfigSchema.parse(
    Bun.JSONC.parse(
      await Bun.file(path.join(relayFolder, 'wrangler.jsonc')).text()
    )
  )
}

export interface Cloudflare {
  token: string
  account: string
  /** What Wrangler reads to sign in: given to each Wrangler run alone. */
  env: Record<string, string>
}

/**
 * The account comes from `wrangler.jsonc`; the token from
 * CLOUDFLARE_API_TOKEN when it's set, otherwise from Bitwarden.
 */
export async function cloudflare(): Promise<Cloudflare> {
  const {account_id: account} = await relayConfig()

  const fromShell = process.env.CLOUDFLARE_API_TOKEN

  const token =
    fromShell === undefined || fromShell === ''
      ? await fromBitwarden('password', BITWARDEN_ITEMS.cloudflareToken)
      : fromShell

  return {
    token,
    account,
    env: {CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account},
  }
}

export async function keyIsSet({env}: Cloudflare): Promise<boolean> {
  return hasSecret(
    await run([wrangler, 'secret', 'list'], {
      cwd: relayFolder,
      quiet: true,
      env,
    }),
    KEY_SECRET
  )
}

/**
 * Reads the GitHub App's key from Bitwarden and hands it to Cloudflare through
 * Wrangler's input, converted for WebCrypto in memory. It never touches the
 * disk.
 */
export async function putKey({env}: Cloudflare) {
  const key = pkcs8Of(await fromBitwarden('notes', BITWARDEN_ITEMS.githubKey))

  if (key === null) {
    stop([
      `The notes of "${BITWARDEN_ITEMS.githubKey}" in Bitwarden hold no private key.`,
      'Paste the whole .pem GitHub gave you there, BEGIN and END lines included.',
    ])
  }

  await run([wrangler, 'secret', 'put', KEY_SECRET], {
    cwd: relayFolder,
    env,
    input: key,
  })
}
