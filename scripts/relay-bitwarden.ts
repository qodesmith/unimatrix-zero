import {z} from 'zod'

import {run, stop} from './relay-run.ts'

/** The Bitwarden items the relay's scripts read, by their exact names. */
export const BITWARDEN_ITEMS = {
  /** Its password field holds the Cloudflare API token. */
  cloudflareToken: 'Unimatrix Zero relay deploy API token',
  /** Its notes hold the GitHub App's private key, as GitHub gave it. */
  githubKey: 'Unimatrix Zero relay GitHub App private key',
}

/** What `bw status` says about the vault, read loosely. */
const BitwardenStatusSchema = z.looseObject({
  status: z.enum(['unauthenticated', 'locked', 'unlocked']),
})

let session: Record<string, string> | null = null

const STAYED_LOCKED = [
  'Bitwarden stayed locked. Run this from a terminal, where it can ask for your master password.',
]

const WRONG_PASSWORD = [
  'Bitwarden stayed locked. Check your master password and run this again.',
]

/** `bw` can crash on a prompt it can't show and still exit 0, with no session. */
async function unlock(): Promise<string> {
  const opened = await run(['bw', 'unlock', '--raw'], {
    quiet: true,
    failure: WRONG_PASSWORD,
  })

  if (opened === '') stop(STAYED_LOCKED)

  return opened
}

/**
 * The vault, unlocked once per run. `bw unlock` asks for the master password
 * itself, and the session reaches `bw` only through its environment.
 */
async function unlocked(): Promise<Record<string, string>> {
  if (session) return session

  if (!Bun.which('bw')) {
    stop([
      'The Bitwarden CLI isn’t installed. Install it (bun add -g @bitwarden/cli), run bw login once, then try again.',
    ])
  }

  const {status} = BitwardenStatusSchema.parse(
    JSON.parse(await run(['bw', 'status'], {quiet: true}))
  )

  if (status === 'unauthenticated') {
    stop(['Run bw login once, then try again.'])
  }

  session = status === 'locked' ? {BW_SESSION: await unlock()} : {}

  await run(['bw', 'sync'], {quiet: true, env: session})

  return session
}

/** One field of one item. Stops, naming the item, when it isn't there. */
export async function fromBitwarden(
  field: 'password' | 'notes',
  item: string
): Promise<string> {
  const env = await unlocked()

  const missing = [
    `Bitwarden has no one item named "${item}" with its ${field} filled in.`,
    'Name the item exactly that (shared/relay/README.md lists them).',
  ]

  const value = await run(['bw', 'get', field, item], {
    quiet: true,
    env,
    failure: missing,
  })

  if (value === '') stop(missing)

  return value
}
