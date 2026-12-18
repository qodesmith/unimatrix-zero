import {createPrivateKey} from 'node:crypto'
import {z} from 'zod'

/** Dependabot moves Wrangler weekly, once a release is past its cooldown. */
const STUCK_AFTER_DAYS = 60

const DAY_MS = 24 * 60 * 60 * 1000

export const Bumps = z.array(
  z.strictObject({number: z.int(), title: z.string()})
)

interface PinFacts {
  pinned: string
  /** Wrangler's newest release on npm. */
  latest: string
  /** When the deploy package's lockfile last changed in git. */
  pinMovedAt: Date
  now: Date
  /** Open Dependabot PRs that move Wrangler. */
  openBumps: z.infer<typeof Bumps>
}

export type PinVerdict =
  | {kind: 'current'}
  | {kind: 'behind'; lines: string[]}
  | {kind: 'stop'; lines: string[]}

/**
 * Whether Wrangler's pin may deploy. An open Dependabot PR has waited out its
 * cooldown and passed CI, so it goes in first. A pin that hasn't moved in
 * `STUCK_AFTER_DAYS` while newer releases exist means Dependabot has stopped.
 */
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

/** The address `wrangler deploy` printed for the Worker. */
export function workerUrlOf(output: string): string | null {
  return /https:\/\/[\w.-]+\.workers\.dev\b/.exec(output)?.[0] ?? null
}

const Switch = z.looseObject({enabled: z.boolean().optional()}).nullish()

/**
 * The deployed Worker's settings as Cloudflare's API answers for
 * `GET /accounts/{account}/workers/workers/{name}`, read loosely: only what
 * could keep a request is checked.
 */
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

/**
 * What in the deployed Worker could keep a request, client addresses
 * included (ADR 0017). Empty when everything is off.
 */
export function keptRequests(
  settings: z.infer<typeof WorkerSettingsSchema>
): string[] {
  const {logpush, observability, tail_consumers: tails} = settings
  const observing = observability?.enabled === true
  const logging = observability?.logs?.enabled === true

  // Invocation logs are part of Workers Logs, and Cloudflare reports them on
  // while logs are off: they keep requests only once observability or logs are on.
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

/**
 * The key in the PKCS#8 form WebCrypto imports. GitHub hands out PKCS#1
 * (`BEGIN RSA PRIVATE KEY`); either form is read, in memory only.
 */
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

/** Whether `wrangler secret list` names the secret. */
export function hasSecret(listed: string, name: string) {
  return SecretListSchema.parse(JSON.parse(listed)).some(
    secret => secret.name === name
  )
}

/** What a status of 0 stands for: the request never got an answer. */
export const NO_ANSWER = 0

function notLive(status: number) {
  return status === 404 || status === NO_ANSWER
}

function answersWrongly(status: number, right: number) {
  return status !== right && !notLive(status)
}

/**
 * A brand-new `workers.dev` address answers 404, or not at all, and can go live
 * between the GET and the POST: that is "not live yet", not the relay failing.
 */
export function answersVerdict(
  get: number,
  post: number
): 'right' | 'not-live-yet' | 'wrong' {
  if (get === 405 && post === 400) return 'right'

  return answersWrongly(get, 405) || answersWrongly(post, 400)
    ? 'wrong'
    : 'not-live-yet'
}
