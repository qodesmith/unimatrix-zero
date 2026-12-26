import {createPrivateKey} from 'node:crypto'
import {z} from 'zod'

const STUCK_AFTER_DAYS = 60

const DAY_MS = 24 * 60 * 60 * 1000

export const Bumps = z.array(
  z.strictObject({number: z.int(), title: z.string()})
)

interface PinFacts {
  pinned: string
  latest: string
  pinMovedAt: Date
  now: Date
  openBumps: z.infer<typeof Bumps>
}

export type PinVerdict =
  | {kind: 'current'}
  | {kind: 'behind'; lines: string[]}
  | {kind: 'stop'; lines: string[]}

export function pinVerdict({
  pinned,
  latest,
  pinMovedAt,
  now,
  openBumps,
}: PinFacts): PinVerdict {
  if (openBumps.length > 0) {
    return {
      kind: 'stop',
      lines: [
        `Wrangler ${pinned} has a newer version waiting. Merge it, then deploy:`,
        ...openBumps.map(({number, title}) => `  #${number} ${title}`),
      ],
    }
  }

  if (latest === pinned) return {kind: 'current'}

  const days = Math.floor((now.getTime() - pinMovedAt.getTime()) / DAY_MS)

  if (days > STUCK_AFTER_DAYS) {
    return {
      kind: 'stop',
      lines: [
        `Wrangler is pinned at ${pinned}, unmoved for ${days} days, and ${latest} is out.`,
        'Dependabot should have proposed it by now. Check its runs under Insights → Dependency graph → Dependabot, and the bun entry in .github/dependabot.yml.',
      ],
    }
  }

  return {
    kind: 'behind',
    lines: [
      `Wrangler ${latest} is out; the pin is ${pinned}. Dependabot proposes it once it’s past its cooldown.`,
    ],
  }
}

export function workerUrlOf(output: string): string | null {
  return /https:\/\/[\w.-]+\.workers\.dev\b/.exec(output)?.[0] ?? null
}

const Switch = z.looseObject({enabled: z.boolean().optional()}).nullish()

export const WorkerSettingsSchema = z.looseObject({
  logpush: z.boolean().nullish(),
  observability: z
    .looseObject({
      enabled: z.boolean().optional(),
      logs: z
        .looseObject({
          enabled: z.boolean().optional(),
          invocation_logs: z.boolean().optional(),
        })
        .nullish(),
      traces: Switch,
    })
    .nullish(),
  tail_consumers: z.array(z.unknown()).nullish(),
})

export function keptRequests(
  settings: z.infer<typeof WorkerSettingsSchema>
): string[] {
  const {logpush, observability, tail_consumers: tails} = settings
  const observing = observability?.enabled === true
  const logging = observability?.logs?.enabled === true

  const invocations =
    (observing || logging) && observability.logs?.invocation_logs === true

  const rules: [boolean, string][] = [
    [logpush === true, 'Logpush is on.'],
    [observing, 'Observability is on.'],
    [logging, 'Workers Logs are on.'],
    [invocations, 'Invocation logs are on.'],
    [observability?.traces?.enabled === true, 'Traces are on.'],
    [(tails ?? []).length > 0, 'A Tail Worker reads its requests.'],
  ]

  return rules.flatMap(([on, line]) => (on ? [line] : []))
}

export function pkcs8Of(pem: string): string | null {
  try {
    return createPrivateKey(pem)
      .export({type: 'pkcs8', format: 'pem'})
      .toString()
  } catch {
    return null
  }
}

const SecretListSchema = z.array(z.looseObject({name: z.string()}))

export function hasSecret(listed: string, name: string) {
  return SecretListSchema.parse(JSON.parse(listed)).some(
    secret => secret.name === name
  )
}

export const NO_ANSWER = 0

function notLive(status: number) {
  return status === 404 || status === NO_ANSWER
}

function answersWrongly(status: number, right: number) {
  return status !== right && !notLive(status)
}

export function answersVerdict(
  get: number,
  post: number
): 'right' | 'not-live-yet' | 'wrong' {
  if (get === 405 && post === 400) return 'right'

  return answersWrongly(get, 405) || answersWrongly(post, 400)
    ? 'wrong'
    : 'not-live-yet'
}
