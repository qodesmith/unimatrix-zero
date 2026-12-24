import type {Command} from '@uz/contract/commands'
import type {ProviderId} from '@uz/contract/providers'

import {PROVIDER_NAMES, ProviderIdSchema} from '@uz/contract/providers'
import {z} from 'zod'

import {fail} from './release-live-app.ts'

/** Playwright's page of the app window. */
interface AppPage {
  evaluate: (script: string) => Promise<z.core.util.JSONType>
}

const WAIT_MS = 120_000
const PERSON_OR_DOWNLOAD_MINUTES = 15
const LONG_WAIT_MS = PERSON_OR_DOWNLOAD_MINUTES * 60_000
const WORD = 'HERON'

// A shell release runs these against the published bundle, whose contract can be
// older than the checkout's, so each schema holds only what the script reads.
const Snapshot = z.looseObject({
  providers: z.array(
    z.looseObject({
      provider: z.string(),
      status: z.string(),
      program: z
        .looseObject({state: z.string(), message: z.string().optional()})
        .nullish(),
    })
  ),
  models: z.record(
    ProviderIdSchema,
    z.array(z.looseObject({id: z.string(), isDefault: z.boolean()}))
  ),
})

const Tree = z.looseObject({id: z.string()})

const Turns = z.looseObject({
  replies: z.array(
    z.looseObject({
      status: z.string(),
      content: z.array(z.unknown()),
      failure: z.looseObject({code: z.string().optional()}).nullable(),
    })
  ),
})

export async function waitFor<T>(
  what: string,
  check: () => Promise<T | null>,
  limitMs = WAIT_MS
) {
  const until = Date.now() + limitMs

  while (Date.now() < until) {
    const found = await check()

    if (found !== null) return found

    await Bun.sleep(500)
  }

  return fail(`timed out waiting for ${what}`)
}

const OutcomeSchema = z.object({ok: z.literal(true), value: z.unknown()})

async function send<T>(page: AppPage, command: Command, result: z.ZodType<T>) {
  const outcome = OutcomeSchema.safeParse(
    await page.evaluate(`window.uz.send(${JSON.stringify(command)})`)
  )

  if (!outcome.success) fail(`the app refused ${command.type}`)

  return result.parse(outcome.data.value)
}

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- the app window boundary: Snapshot parses it below
export function providerIn(snapshot: unknown, provider: ProviderId) {
  const {providers, models} = Snapshot.parse(snapshot)
  const found = providers.find(status => status.provider === provider)
  const listed = models[provider]

  return {
    status: found?.status,
    program: found?.program ?? null,
    model: listed.find(model => model.isDefault) ?? listed[0] ?? null,
  }
}

async function lookAt(page: AppPage, provider: ProviderId) {
  const snapshot = await page.evaluate(`new Promise(resolve => {
    const stop = window.uz.subscribe(event => {
      if (event.type !== 'SNAPSHOT') return
      resolve(event)
      setTimeout(() => stop())
    })
  })`)

  return providerIn(snapshot, provider)
}

/** Resolves to whether a person had to sign in. */
async function waitUntilConnected(page: AppPage, provider: ProviderId) {
  const name = PROVIDER_NAMES[provider]
  let until = Date.now() + WAIT_MS
  let asked = false

  while (Date.now() < until) {
    const {status, model} = await lookAt(page, provider)

    if (status === 'ready' && model) return asked

    if (!asked && (status === 'not-connected' || status === 'signed-out')) {
      asked = true
      until = Date.now() + LONG_WAIT_MS

      console.log(
        `\n${status === 'signed-out' ? 'Sign in to' : 'Connect'} ${name} in the app window that’s open. The tests carry on once it’s connected (waiting up to ${PERSON_OR_DOWNLOAD_MINUTES} minutes).`
      )
    }

    await Bun.sleep(500)
  }

  return fail(
    asked
      ? `${name} wasn’t connected within ${PERSON_OR_DOWNLOAD_MINUTES} minutes. Try again when you can sign in.`
      : `timed out waiting for ${name} to be ready`
  )
}

export async function connectAll(page: AppPage, onSignedIn: () => void) {
  let asked = false

  for (const provider of ProviderIdSchema.options) {
    if (!(await waitUntilConnected(page, provider))) continue

    asked = true
    // Before the next wait, so a run that ends there keeps this sign-in.
    onSignedIn()
  }

  if (asked) console.log('Both Providers are connected.')
}

/** Only signing in downloads a program, so one a bundle newly pins is missing. */
async function downloadProgram(page: AppPage, provider: ProviderId) {
  const name = PROVIDER_NAMES[provider]
  console.log(`Downloading the version of ${name} this bundle uses…`)
  await send(page, {type: 'provider.download-again', provider}, z.unknown())

  await waitFor(
    `${name} to download`,
    async () => {
      const {status, program} = await lookAt(page, provider)

      if (program?.state === 'download-failed') {
        fail(`${name} didn’t download: ${program.message}`)
      }

      if (program?.state === 'still-wont-start' || status === 'failed') {
        fail(`${name} downloaded, but won’t start.`)
      }

      return status === 'ready' && program === null ? true : null
    },
    LONG_WAIT_MS
  )
}

async function replyFrom(page: AppPage, provider: ProviderId) {
  const name = PROVIDER_NAMES[provider]
  const {model} = await lookAt(page, provider)

  if (!model) return fail(`${name} lists no Models`)

  const tree = await send(page, {type: 'tree.create'}, Tree)

  await send(
    page,
    {
      type: 'prompt.send',
      treeId: tree.id,
      parentReplyId: null,
      text: `Reply with only the word ${WORD}.`,
      model: {provider, model: model.id},
    },
    z.unknown()
  )

  const reply = await waitFor(`${name}'s Reply`, async () => {
    const {replies} = await send(
      page,
      {type: 'tree.turns', treeId: tree.id},
      Turns
    )

    return replies.find(found => found.status !== 'streaming') ?? null
  })

  await send(page, {type: 'trees.delete', treeIds: [tree.id]}, z.unknown())

  return reply
}

export async function requireReply(
  page: AppPage,
  provider: ProviderId,
  onSignedIn: () => void
) {
  const name = PROVIDER_NAMES[provider]
  let reply = await replyFrom(page, provider)

  if (reply.failure?.code === 'program-wont-start') {
    await downloadProgram(page, provider)
    reply = await replyFrom(page, provider)
  }

  if (reply.failure?.code === 'signed-out') {
    await connectAll(page, onSignedIn)
    reply = await replyFrom(page, provider)
  }

  const said = JSON.stringify(reply.content)

  if (reply.status !== 'complete' || !said.includes(WORD)) {
    fail(
      `${name}'s Reply is ${reply.status}: ${said} ${JSON.stringify(reply.failure)}`
    )
  }

  console.log(`${name} answered.`)
}
