import {z} from 'zod'

/** GitHub's REST API as far as the relay uses it, kept in memory. */

export interface FakeIssue {
  number: number
  title: string
  state: 'open' | 'closed'
  state_reason: 'completed' | 'not_planned' | 'duplicate' | 'reopened' | null
}

interface FakeComment {
  id: number
  issue: number
  body: string
}

export interface SentRequest {
  method: string
  url: URL
  headers: Headers
  body: string
}

type Route =
  | 'token'
  | 'search'
  | 'create-issue'
  | 'list-comments'
  | 'create-comment'
  | 'update-comment'
  | 'manifest'

export const MANIFEST_URL = 'https://example.com/manifest.json'

const API = 'https://api.github.com'

export type Json =
  | string
  | number
  | boolean
  | null
  | Json[]
  | {[key: string]: Json | undefined}

function json(value: Json, status = 200): Response {
  return Response.json(value, {status})
}

const TitleSchema = z.object({title: z.string()})

const BodySchema = z.object({body: z.string()})

function routeOf(method: string, url: URL): Route | null {
  if (url.href === MANIFEST_URL) return 'manifest'

  if (url.origin !== API) return null

  const {pathname} = url

  const routes: [string, RegExp, Route][] = [
    ['POST', /^\/app\/installations\/\d+\/access_tokens$/, 'token'],
    ['GET', /^\/search\/issues$/, 'search'],
    ['POST', /^\/repos\/[\w.-]+\/[\w.-]+\/issues$/, 'create-issue'],
    [
      'GET',
      /^\/repos\/[\w.-]+\/[\w.-]+\/issues\/\d+\/comments$/,
      'list-comments',
    ],
    [
      'POST',
      /^\/repos\/[\w.-]+\/[\w.-]+\/issues\/\d+\/comments$/,
      'create-comment',
    ],
    [
      'PATCH',
      /^\/repos\/[\w.-]+\/[\w.-]+\/issues\/comments\/\d+$/,
      'update-comment',
    ],
  ]

  return (
    routes.find(
      ([verb, path]) => verb === method && path.test(pathname)
    )?.[2] ?? null
  )
}

function numberIn(pathname: string, after: string): number {
  return Number(pathname.split(`/${after}/`)[1]?.split('/')[0])
}

/**
 * A fake GitHub: it records every request and answers from `issues`,
 * `comments` and `manifest`. A route named in `failing` answers 500; the
 * manifest, on GitHub Pages rather than the API, fails to connect instead.
 */
export function fakeGitHub() {
  const issues: FakeIssue[] = []
  const comments: FakeComment[] = []
  const sent: SentRequest[] = []
  const failing = new Set<Route>()

  let manifest: Json = {}
  let nextComment = 1

  const answers: Record<Route, (url: URL, body: string) => Response> = {
    token() {
      return json(
        {token: 'ghs_installation', expires_at: '2026-12-16T13:00:00Z'},
        201
      )
    },

    search() {
      return json({
        total_count: issues.length,
        items: issues
          .toSorted((a, b) => b.number - a.number)
          .map(({number, title, state, state_reason}) => {
            return {number, title, state, state_reason}
          }),
      })
    },

    'create-issue'(_url, body) {
      const {title} = TitleSchema.parse(JSON.parse(body))
      const number = Math.max(100, ...issues.map(issue => issue.number)) + 1

      issues.push({number, title, state: 'open', state_reason: null})

      return json({number}, 201)
    },

    'list-comments'(url) {
      return json(
        comments.flatMap(({id, issue, body}) =>
          issue === numberIn(url.pathname, 'issues') ? [{id, body}] : []
        )
      )
    },

    'create-comment'(url, body) {
      const id = nextComment++
      const {body: text} = BodySchema.parse(JSON.parse(body))

      comments.push({id, issue: numberIn(url.pathname, 'issues'), body: text})

      return json({id}, 201)
    },

    'update-comment'(url, body) {
      const comment = comments.find(
        ({id}) => id === numberIn(url.pathname, 'comments')
      )

      const {body: text} = BodySchema.parse(JSON.parse(body))

      if (comment) comment.body = text

      return json({id: comment?.id})
    },

    manifest() {
      return json(manifest)
    },
  }

  async function fetch(...[input, init]: Parameters<typeof globalThis.fetch>) {
    const request = new Request(input, init)
    const url = new URL(request.url)
    const body = await request.text()

    sent.push({method: request.method, url, headers: request.headers, body})

    const route = routeOf(request.method, url)

    if (route === null) return json({message: 'Not Found'}, 404)

    if (failing.has(route) && route === 'manifest') {
      throw new TypeError('fetch failed')
    }

    if (failing.has(route)) return json({message: 'Server Error'}, 500)

    return answers[route](url, body)
  }

  /** What was sent to one route, in order. */
  function sentTo(route: Route): SentRequest[] {
    return sent.filter(({method, url}) => routeOf(method, url) === route)
  }

  return {
    fetch,
    issues,
    comments,
    sent,
    sentTo,
    failing,
    setManifest(served: Json) {
      manifest = served
    },
  }
}
