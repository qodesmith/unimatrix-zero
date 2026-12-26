import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {z} from 'zod'

const MAX_BUFFER = 256 * 1024 * 1024

const execFileAsync = promisify(execFile)

async function output(root: string, program: string, args: string[]) {
  const {stdout} = await execFileAsync(program, args, {
    cwd: root,
    maxBuffer: MAX_BUFFER,
  })

  return stdout
}

export async function git(root: string, ...args: string[]) {
  return output(root, 'git', args)
}

export async function gh(root: string, ...args: string[]) {
  return output(root, 'gh', args)
}

const Pull = z.object({
  number: z.int(),
  title: z.string(),
  body: z.string(),
  url: z.string(),
  state: z.enum(['OPEN', 'CLOSED', 'MERGED']),
  author: z.object({login: z.string()}),
  baseRefOid: z.string(),
  headRefOid: z.string(),
  closingIssuesReferences: z.array(z.object({url: z.string()})),
})

export type Pull = z.infer<typeof Pull>

export async function readPull(root: string, number: number) {
  const fields = Object.keys(Pull.shape).join(',')

  return Pull.parse(
    JSON.parse(await gh(root, 'pr', 'view', String(number), '--json', fields))
  )
}

const Issue = z.object({
  number: z.int(),
  title: z.string(),
  body: z.string(),
  comments: z.array(
    z.object({author: z.object({login: z.string()}), body: z.string()})
  ),
})

async function readIssue(root: string, url: string) {
  const fields = Object.keys(Issue.shape).join(',')

  return Issue.parse(
    JSON.parse(await gh(root, 'issue', 'view', url, '--json', fields))
  )
}

function issueText({number, title, body, comments}: z.infer<typeof Issue>) {
  const said = comments.map(
    comment => `## Comment by ${comment.author.login}\n\n${comment.body}`
  )

  return [`# It closes issue #${number}: ${title}`, body, ...said].join('\n\n')
}

/** What the PR set out to do: its own words, and the issues it closes. */
export async function intentOf(root: string, pull: Pull) {
  const issues = await Promise.all(
    pull.closingIssuesReferences.map(async ({url}) => readIssue(root, url))
  )

  return [
    `# PR #${pull.number}: ${pull.title}`,
    pull.body,
    ...issues.map(issueText),
  ].join('\n\n')
}

const Checks = z.array(
  z.object({
    name: z.string(),
    bucket: z.enum(['pass', 'fail', 'pending', 'skipping', 'cancel']),
  })
)

const Stdout = z.object({stdout: z.string()})

/** CI's checks on the PR, or none when it has none. */
export async function readChecks(root: string, number: number) {
  const args = ['pr', 'checks', String(number), '--json', 'name,bucket']

  try {
    return Checks.parse(JSON.parse(await gh(root, ...args)))
  } catch (error) {
    // gh exits 8 while a check is pending and 1 when one failed, after it has
    // printed them, and 1 with nothing printed when the PR has none.
    const printed = Stdout.safeParse(error).data?.stdout.trim()

    if (printed === undefined) throw error

    return printed === '' ? [] : Checks.parse(JSON.parse(printed))
  }
}

/** Why the PR isn't ready to review, or null when CI passed. */
export function notReady(checks: z.infer<typeof Checks>) {
  if (checks.length === 0) return 'CI has run no checks on it.'

  const waiting = checks.filter(({bucket}) => bucket === 'pending')

  const failed = checks.filter(
    ({bucket}) => bucket === 'fail' || bucket === 'cancel'
  )

  if (failed.length > 0) {
    return `CI failed: ${failed.map(({name}) => name).join(', ')}.`
  }

  if (waiting.length > 0) {
    return `CI is still running: ${waiting.map(({name}) => name).join(', ')}.`
  }

  return null
}

/** Fetches the PR's commits and finds where it left its base branch. */
export async function fetchCommits(root: string, pull: Pull) {
  const {number, baseRefOid, headRefOid} = pull

  await git(
    root,
    'fetch',
    '--quiet',
    '--no-tags',
    'origin',
    `refs/pull/${number}/head`,
    baseRefOid
  )

  const base = await git(root, 'merge-base', baseRefOid, headRefOid)

  return {base: base.trim(), head: headRefOid}
}

export async function diffOf(input: {
  root: string
  base: string
  head: string
  context: number
  files?: string[]
}) {
  const {root, base, head, context, files = []} = input

  return git(
    root,
    '-c',
    'core.quotePath=false',
    'diff',
    `--unified=${context}`,
    '--no-color',
    '--no-ext-diff',
    '--src-prefix=a/',
    '--dst-prefix=b/',
    base,
    head,
    '--',
    ...files
  )
}
