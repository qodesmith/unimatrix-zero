import {z} from 'zod'

import {appJwt} from './app-token'

const API = 'https://api.github.com'

export type Fetch = typeof globalThis.fetch

export interface GitHubApp {
  /** The App's client id, or its App id. */
  appId: string
  /** PKCS#8 PEM. GitHub hands out PKCS#1, which the README converts. */
  privateKey: string
  installationId: string
  /** `owner/name`. */
  repo: string
}

class GitHubError extends Error {
  override name = 'GitHubError'
}

const TokenSchema = z.object({token: z.string().min(1)})

const NumberedSchema = z.object({number: z.int().positive()})

const IssueHitSchema = z.object({
  number: z.int().positive(),
  title: z.string(),
  state: z.enum(['open', 'closed']),
  state_reason: z.string().nullish(),
})

export type IssueHit = z.infer<typeof IssueHitSchema>

const SearchSchema = z.object({items: z.array(IssueHitSchema)})

const CommentSchema = z.object({
  id: z.int().positive(),
  body: z.string().nullish(),
})

export type IssueComment = z.infer<typeof CommentSchema>

const COMMENTS_PAGE_SIZE = 100

/** Enough pages for any issue the relay tallies on; it stops at a short page. */
const COMMENTS_MAX_PAGES = 10

export interface NewIssue {
  title: string
  body: string
  labels: string[]
}

type Payload = NewIssue | {body: string}

const HEADERS = {
  Accept: 'application/vnd.github+json',
  'User-Agent': 'unimatrix-zero-relay',
  'X-GitHub-Api-Version': '2022-11-28',
}

/**
 * The calls the relay makes as the GitHub App's installation: it can file
 * issues and comment on this one repo, nothing else (ADR 0017).
 */
export function gitHub(app: GitHubApp, fetch: Fetch, now: () => number) {
  const repoPath = `/repos/${app.repo}`
  let token: Promise<string> | null = null

  async function call<T>(
    method: string,
    path: string,
    schema: z.ZodType<T>,
    options: {auth: string; body?: Payload}
  ): Promise<T> {
    const response = await fetch(`${API}${path}`, {
      method,
      headers: {
        ...HEADERS,
        Authorization: `Bearer ${options.auth}`,
        ...(options.body ? {'Content-Type': 'application/json'} : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    })

    if (!response.ok) {
      throw new GitHubError(`GitHub answered ${response.status} to ${method}`)
    }

    return schema.parse(await response.json())
  }

  async function installationToken(): Promise<string> {
    const jwt = await appJwt(app.appId, app.privateKey, now())

    const {token: issued} = await call(
      'POST',
      `/app/installations/${app.installationId}/access_tokens`,
      TokenSchema,
      {auth: jwt}
    )

    return issued
  }

  async function asInstallation<T>(
    method: string,
    path: string,
    schema: z.ZodType<T>,
    body?: Payload
  ): Promise<T> {
    token ??= installationToken()

    return call(method, path, schema, {auth: await token, body})
  }

  return {
    /** Issues whose title GitHub's fuzzy search matches to `text`, newest first. */
    async searchTitles(text: string): Promise<IssueHit[]> {
      const query = new URLSearchParams({
        q: `repo:${app.repo} is:issue "${text}" in:title`,
        sort: 'created',
        order: 'desc',
      })

      const {items} = await asInstallation(
        'GET',
        `/search/issues?${query}`,
        SearchSchema
      )

      return items
    },

    async createIssue(issue: NewIssue): Promise<number> {
      const {number} = await asInstallation(
        'POST',
        `${repoPath}/issues`,
        NumberedSchema,
        issue
      )

      return number
    },

    async comments(issue: number): Promise<IssueComment[]> {
      const all: IssueComment[] = []

      for (let page = 1; page <= COMMENTS_MAX_PAGES; page++) {
        const comments = await asInstallation(
          'GET',
          `${repoPath}/issues/${issue}/comments?per_page=${COMMENTS_PAGE_SIZE}&page=${page}`,
          z.array(CommentSchema)
        )

        all.push(...comments)

        if (comments.length < COMMENTS_PAGE_SIZE) break
      }

      return all
    },

    async addComment(issue: number, body: string): Promise<void> {
      await asInstallation(
        'POST',
        `${repoPath}/issues/${issue}/comments`,
        CommentSchema,
        {body}
      )
    },

    async editComment(id: number, body: string): Promise<void> {
      await asInstallation(
        'PATCH',
        `${repoPath}/issues/comments/${id}`,
        CommentSchema,
        {body}
      )
    },
  }
}

export type GitHub = ReturnType<typeof gitHub>
