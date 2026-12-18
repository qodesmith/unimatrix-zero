import {z} from 'zod'

import {run, stop} from './relay-run.ts'

/** The Bitwarden items the relay's scripts read, by their exact names. */
export const BITWARDEN_ITEMS = {
  cloudflareToken: 'Unimatrix Zero relay deploy API token',
  githubKey: 'Unimatrix Zero relay GitHub App private key',
}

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
async function unlock() {
  const opened = await run(['bw', 'unlock', '--raw'], {
    quiet: true,
    failure: WRONG_PASSWORD,
  })

  if (opened === '') stop(STAYED_LOCKED)

  return opened
}

/**
 * `bw unlock` asks for the master password itself, and the session reaches `bw`
 * only through its environment.
 */
async function unlocked() {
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

/**
 * One item's notes: a Secure Note has no password field to read. Stops, naming
 * the item, when it isn't there.
 */
export async function fromBitwarden(item: string) {
  const env = await unlocked()

  const missing = [
    `Bitwarden has no one Secure Note named "${item}" with its notes filled in.`,
    'Name the note exactly that (shared/relay/README.md lists them).',
  ]

  const value = await run(['bw', 'get', 'notes', item], {
    quiet: true,
    env,
    failure: missing,
  })

  if (value === '') stop(missing)

  return value
}

const ItemsSchema = z.array(z.looseObject({name: z.string()}))

/**
 * Saves a new Secure Note. The secret reaches `bw` on its input, never in its
 * arguments, and `bw`'s echo of the item is never printed.
 */
export async function toBitwarden(item: string, notes: string) {
  const env = await unlocked()

  const found = ItemsSchema.parse(
    JSON.parse(
      await run(['bw', 'list', 'items', '--search', item], {quiet: true, env})
    )
  )

  if (found.some(({name}) => name === item)) {
    stop([`Bitwarden already has a note named "${item}". Nothing was changed.`])
  }

  const note = {
    type: 2,
    name: item,
    notes,
    secureNote: {type: 0},
    organizationId: null,
    folderId: null,
    favorite: false,
    fields: [],
    login: null,
    card: null,
    identity: null,
    reprompt: 0,
  }

  await run(['bw', 'create', 'item'], {
    quiet: true,
    env,
    input: Buffer.from(JSON.stringify(note)).toString('base64'),
    failure: [`Bitwarden didn't save "${item}". Nothing was changed.`],
  })
}
