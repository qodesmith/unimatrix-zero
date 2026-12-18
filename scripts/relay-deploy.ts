/**
 * Deploys the Report relay from the maintainer's machine: only merged code,
 * only a current Wrangler, and only a Worker that keeps nothing (ADR 0017).
 */
import type {Cloudflare} from './relay-cloudflare.ts'

import path from 'node:path'
import {z} from 'zod'

import {cloudflare, keyIsSet, putKey, relayConfig} from './relay-cloudflare.ts'
import {
  Bumps,
  NO_ANSWER,
  WorkerSettingsSchema,
  answersVerdict,
  keptRequests,
  pinVerdict,
  workerUrlOf,
} from './relay-deploy-checks.ts'
import {deployFolder, run, runWrangler, step, stop} from './relay-run.ts'

/**
 * Untracked files don't stop the deploy: one ships only by shadowing a tracked
 * file, as `app-token.tsx` would shadow `app-token.ts`.
 */
async function onMergedMain() {
  const changed = await run(
    ['git', 'status', '--porcelain', '--untracked-files=no'],
    {quiet: true}
  )

  if (changed !== '') {
    stop([
      'Commit or set aside your changes to tracked files first: only merged code deploys.',
    ])
  }

  await run(['git', 'fetch', '--quiet', 'origin', 'main'], {quiet: true})

  const [here, merged] = await Promise.all([
    run(['git', 'rev-parse', 'HEAD'], {quiet: true}),
    run(['git', 'rev-parse', 'origin/main'], {quiet: true}),
  ])

  if (here !== merged) {
    stop(['Check out origin/main first: only merged code deploys.'])
  }
}

const Versioned = z.looseObject({version: z.string()})

async function checkPin() {
  const pinned = Versioned.parse(
    await Bun.file(
      path.join(deployFolder, 'node_modules/wrangler/package.json')
    ).json()
  ).version

  const latest = Versioned.parse(
    await (await fetch('https://registry.npmjs.org/wrangler/latest')).json()
  ).version

  const movedAt = await run(
    ['git', 'log', '-1', '--format=%cI', '--', 'shared/relay/deploy/bun.lock'],
    {quiet: true}
  )

  const openBumps = Bumps.parse(
    JSON.parse(
      await run(
        [
          'gh',
          'pr',
          'list',
          '--state',
          'open',
          '--author',
          'app/dependabot',
          '--search',
          'wrangler in:title',
          '--json',
          'number,title',
        ],
        {quiet: true}
      )
    )
  )

  const verdict = pinVerdict({
    pinned,
    latest,
    pinMovedAt: new Date(movedAt),
    now: new Date(),
    openBumps,
  })

  if (verdict.kind === 'stop') stop(verdict.lines)

  console.log(
    verdict.kind === 'current'
      ? `Wrangler ${pinned} is the latest release.`
      : verdict.lines.join('\n')
  )
}

/** A first deploy's `workers.dev` address can take a minute or two to answer. */
const LIVE_WITHIN_MS = 2 * 60 * 1000

const RETRY_EVERY_MS = 5000

const REQUEST_TIMEOUT_MS = 10_000

function shown(status: number) {
  return status === NO_ANSWER ? 'no answer' : String(status)
}

async function statusOf(url: string, init?: RequestInit) {
  try {
    return (
      await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    ).status
  } catch {
    return NO_ANSWER
  }
}

/** Neither request reaches GitHub: the method and the schema turn them away. */
async function checkAnswers(url: string) {
  const giveUpAt = Date.now() + LIVE_WITHIN_MS
  let waited = false

  for (;;) {
    const get = await statusOf(url)
    const post = await statusOf(url, {method: 'POST', body: '{}'})
    const verdict = answersVerdict(get, post)

    if (verdict === 'right') break

    if (verdict === 'wrong' || Date.now() >= giveUpAt) {
      stop([
        `The Worker is deployed, but a GET got ${shown(get)} and an empty POST got ${shown(post)}: they should get 405 and 400.`,
        ...(verdict === 'not-live-yet'
          ? [
              'Its address still isn’t live. Wait a few minutes, then run bun run deploy again.',
            ]
          : []),
      ])
    }

    if (!waited) console.log('Waiting for the new address to answer…')

    waited = true
    await Bun.sleep(RETRY_EVERY_MS)
  }

  console.log('It turns away a GET and a Report that isn’t one.')
}

const SettingsAnswer = z.looseObject({
  success: z.boolean(),
  result: WorkerSettingsSchema.nullable(),
})

async function checkKeepsNothing(worker: string, {token, account}: Cloudflare) {
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${account}/workers/workers/${worker}`,
    {headers: {authorization: `Bearer ${token}`}}
  )

  const answer = SettingsAnswer.parse(await response.json())

  if (!answer.success || answer.result === null) {
    stop([
      `The Worker is deployed, but Cloudflare wouldn’t give its settings (${response.status}). Check them in the dashboard: Worker → Settings → Observability.`,
    ])
  }

  const kept = keptRequests(answer.result)

  if (kept.length > 0) {
    stop([
      'The Worker is deployed, but it can keep requests, client addresses among them:',
      ...kept.map(line => `  ${line}`),
      'Turn these off in the dashboard (Worker → Settings → Observability), and check wrangler.jsonc.',
    ])
  }

  console.log('Logs, traces, Logpush and Tail Workers are all off.')
}

async function deploy({env}: Cloudflare) {
  const output = await runWrangler(['deploy'], {env})

  const url = workerUrlOf(output)

  if (url === null) {
    stop([
      'The Worker is deployed, but Wrangler printed no workers.dev address to check.',
    ])
  }

  return url
}

const steps: [string, () => Promise<void>][] = [
  ['Checking this is merged code', onMergedMain],
  [
    'Installing the pinned Wrangler',
    async () => {
      await run(['bun', 'install', '--frozen-lockfile'], {cwd: deployFolder})
    },
  ],
  [
    'Running the relay’s tests',
    async () => {
      await run([
        'bun',
        'run',
        'scripts/vitest.ts',
        'run',
        '--project',
        'node',
        'shared/relay',
      ])
    },
  ],
  ['Checking Wrangler’s pin', checkPin],
]

for (const [name, action] of steps) {
  step(name)
  await action()
}

step('Signing in to Cloudflare')

const access = await cloudflare()

step('Deploying')

const url = await deploy(access)
const {name: worker} = await relayConfig()

step(`Checking ${url}`)

await checkAnswers(url)

await checkKeepsNothing(worker, access)

step('Checking the GitHub App’s key')

if (await keyIsSet(access)) {
  console.log('Cloudflare holds it. To replace it, run bun run set-key.')
} else {
  await putKey(access)
  console.log('Set from Bitwarden.')
}

console.log('\nThe relay is deployed.')
