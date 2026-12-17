/**
 * Deploys the Report relay from the maintainer's machine: only merged code,
 * only a current Wrangler, and only a Worker that keeps nothing (ADR 0017).
 * Run it as `bun run deploy` in `shared/relay`.
 */
import path from 'node:path'
import {z} from 'zod'

import {
  WorkerSettingsSchema,
  keptRequests,
  pinVerdict,
  workerUrlOf,
} from './relay-deploy-checks.ts'

const root = path.resolve(import.meta.dirname, '..')
const deployFolder = path.join(root, 'shared/relay/deploy')

function stop(lines: string[]): never {
  console.error(lines.join('\n'))
  process.exit(1)
}

function step(name: string) {
  console.log(`\n▸ ${name}`)
}

/** Runs a command, echoing its output, and stops the deploy if it fails. */
async function run(
  command: string[],
  {cwd = root, quiet = false}: {cwd?: string; quiet?: boolean} = {}
): Promise<string> {
  const child = Bun.spawn(command, {
    cwd,
    stdout: 'pipe',
    stderr: 'inherit',
    env: {...process.env, WRANGLER_SEND_METRICS: 'false'},
  })

  const output = await new Response(child.stdout).text()

  if (!quiet) process.stdout.write(output)

  if ((await child.exited) !== 0) stop([`${command.join(' ')} failed.`])

  return output.trim()
}

function credentials() {
  const token = process.env.CLOUDFLARE_API_TOKEN
  const account = process.env.CLOUDFLARE_ACCOUNT_ID

  if (!token || !account) {
    stop([
      'Set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID from Bitwarden first.',
      'The token needs the "Edit Cloudflare Workers" template (shared/relay/README.md).',
    ])
  }

  return {token, account}
}

async function onMergedMain() {
  if ((await run(['git', 'status', '--porcelain'], {quiet: true})) !== '') {
    stop(['Commit or set aside your changes first: only merged code deploys.'])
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

const Bumps = z.array(z.strictObject({number: z.int(), title: z.string()}))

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

/** Neither request reaches GitHub: the method and the schema turn them away. */
async function checkAnswers(url: string) {
  const asked = await fetch(url)
  const empty = await fetch(url, {method: 'POST', body: '{}'})

  if (asked.status !== 405 || empty.status !== 400) {
    stop([
      `The Worker is deployed, but it answered a GET with ${asked.status} (not 405) and an empty POST with ${empty.status} (not 400).`,
    ])
  }

  console.log('It turns away a GET and a Report that isn’t one.')
}

const SettingsAnswer = z.looseObject({
  success: z.boolean(),
  result: WorkerSettingsSchema.nullable(),
})

async function checkKeepsNothing(
  worker: string,
  {token, account}: {token: string; account: string}
) {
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

async function deploy() {
  const output = await run(
    ['./node_modules/.bin/wrangler', 'deploy', '--config', '../wrangler.jsonc'],
    {cwd: deployFolder}
  )

  const url = workerUrlOf(output)

  if (url === null) {
    stop([
      'The Worker is deployed, but Wrangler printed no workers.dev address to check.',
    ])
  }

  return url
}

const keys = credentials()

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

step('Deploying')

const url = await deploy()
const [worker = ''] = new URL(url).hostname.split('.')

step(`Checking ${url}`)

await checkAnswers(url)

await checkKeepsNothing(worker, keys)

console.log('\nThe relay is deployed.')
