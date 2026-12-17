import type {Fetch} from '#modules/github/main'
import type {Report} from '@uz/contract/reports'

import {gitHub} from '#modules/github/main'
import {RelayAnswerSchema, ReportSchema} from '@uz/contract/reports'

import {fileReport} from './file'
import {fixedIn} from './fixed'

/** The Workers Rate Limiting binding, as far as the relay uses it. */
interface RateLimiter {
  limit(options: {key: string}): Promise<{success: boolean}>
}

/**
 * The Worker's bindings: vars and the limiter from wrangler.jsonc, the App's
 * private key a secret.
 */
export interface RelayEnv {
  REPORT_LIMITER: RateLimiter
  GITHUB_APP_ID: string
  GITHUB_APP_PRIVATE_KEY: string
  GITHUB_INSTALLATION_ID: string
  GITHUB_REPO: string
  MANIFEST_URL: string
}

export interface RelayDeps {
  env: RelayEnv
  fetch: Fetch
  now: () => number
}

async function readReport(request: Request): Promise<Report | null> {
  try {
    const parsed = ReportSchema.safeParse(await request.json())

    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

function answer(issue: number, status: number): Response {
  return Response.json(RelayAnswerSchema.parse({issue}), {status})
}

/**
 * Files a Report as a GitHub issue (ADR 0017) and answers the issue's
 * number. It keeps nothing and logs nothing.
 */
export async function handleReport(
  request: Request,
  deps: RelayDeps
): Promise<Response> {
  const {env} = deps

  if (request.method !== 'POST') {
    return new Response(null, {status: 405, headers: {Allow: 'POST'}})
  }

  // The address is the limiter's key for this request alone: never logged or kept.
  const key = request.headers.get('CF-Connecting-IP') ?? 'unknown'
  const {success} = await env.REPORT_LIMITER.limit({key})

  if (!success) return new Response(null, {status: 429})

  const report = await readReport(request)

  if (report === null) return new Response(null, {status: 400})

  const github = gitHub(
    {
      appId: env.GITHUB_APP_ID,
      privateKey: env.GITHUB_APP_PRIVATE_KEY,
      installationId: env.GITHUB_INSTALLATION_ID,
      repo: env.GITHUB_REPO,
    },
    deps.fetch,
    deps.now
  )

  try {
    const filed = await fileReport(github, report, async issue =>
      fixedIn(deps.fetch, env.MANIFEST_URL, issue)
    )

    return answer(filed.issue, filed.created ? 201 : 200)
  } catch {
    return new Response(null, {status: 502})
  }
}
