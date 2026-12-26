import type {Desk, Unfinished} from './review-pr-agents.ts'
import type {Dropped, Settled} from './review-pr-findings.ts'
import type {Pull} from './review-pr-pull.ts'

import {spawnSync} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createInterface} from 'node:readline/promises'
import {parseArgs} from 'node:util'

import {step, stop} from './relay-run.ts'
import {raiseFindings, verifyFindings} from './review-pr-agents.ts'
import {chooseEvent, chooseFindings} from './review-pr-approve.ts'
import {commentOf, placeOf, reviewPayload} from './review-pr-comment.ts'
import {changedFiles, isGenerated} from './review-pr-diff.ts'
import {checkFindings, settle} from './review-pr-findings.ts'
import {lensesFor} from './review-pr-lenses.ts'
import {
  diffOf,
  fetchCommits,
  gh,
  git,
  intentOf,
  notReady,
  readChecks,
  readPull,
} from './review-pr-pull.ts'

const root = path.resolve(import.meta.dirname, '..')

const USAGE = [
  'bun run review-pr 123                review PR 123, then choose what to post',
  'bun run review-pr 123 --draft        only write the draft',
  'bun run review-pr 123 --skip-checks  review it even though CI hasn’t passed',
]

function requestOf() {
  const {values, positionals} = parseArgs({
    allowPositionals: true,
    options: {
      draft: {type: 'boolean', default: false},
      'skip-checks': {type: 'boolean', default: false},
    },
  })

  const [number = '', ...rest] = positionals

  if (!/^#?\d+$/.test(number) || rest.length > 0) return stop(USAGE)

  return {
    number: Number(number.replace('#', '')),
    draftOnly: values.draft || !process.stdin.isTTY,
    skipChecks: values['skip-checks'],
  }
}

function removeOnExit(folder: string) {
  process.once('exit', () => {
    for (const side of ['head', 'base']) {
      spawnSync(
        'git',
        ['worktree', 'remove', '--force', path.join(folder, side)],
        {cwd: root, stdio: 'ignore'}
      )
    }

    fs.rmSync(folder, {recursive: true, force: true})
  })
}

async function layOut(pull: Pull): Promise<Desk> {
  const {base, head} = await fetchCommits(root, pull)
  const plain = await diffOf({root, base, head, context: 0})
  const changed = changedFiles(plain)
  const files = changed.filter(file => !isGenerated(file.path))

  if (files.length === 0) stop(['It changes nothing to review.'])

  const intent = await intentOf(root, pull)

  // Real, since `--restricted` compares real paths and macOS links its
  // temporary folder.
  const folder = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'uz-review-pr-'))
  )

  removeOnExit(folder)

  for (const [side, commit] of Object.entries({head, base})) {
    await git(
      root,
      'worktree',
      'add',
      '--quiet',
      '--detach',
      path.join(folder, side),
      commit
    )
  }

  const generated = changed.filter(file => isGenerated(file.path))

  fs.writeFileSync(
    path.join(folder, 'change.diff'),
    await diffOf({
      root,
      base,
      head,
      context: 5,
      files: ['.', ...generated.map(file => `:(exclude,literal)${file.path}`)],
    })
  )

  fs.writeFileSync(path.join(folder, 'intent.md'), intent)

  return {
    folder,
    saved: path.join(root, '.pr-reviews', String(pull.number)),
    base,
    head,
    intent,
    files,
  }
}

function ruleTextIn(folder: string) {
  return (file: string) => {
    const full = path.resolve(folder, file)

    if (!full.startsWith(folder + path.sep)) return null

    try {
      return fs.readFileSync(full, 'utf8')
    } catch {
      return null
    }
  }
}

function writeDraft(input: {
  pull: Pull
  desk: Desk
  kept: readonly Settled[]
  dropped: readonly Dropped[]
  unfinished: readonly Unfinished[]
}) {
  const {pull, desk, kept, dropped, unfinished} = input
  const file = path.join(desk.saved, 'draft.md')

  const lines = [
    `# Draft review of #${pull.number}: ${pull.title}`,
    `Commit ${desk.head}`,
    ...unfinished.map(
      ({what, reason}) => `**${what} didn’t finish:** ${reason}`
    ),
    `## Findings (${kept.length})`,
    ...kept.map(
      finding =>
        `### ${placeOf(finding)} (${finding.lens}/${finding.category})\n\n${commentOf(finding)}`
    ),
    `## Dropped (${dropped.length})`,
    ...dropped.map(
      ({finding, reason}) =>
        `- ${finding.path}:${finding.line} (${finding.lens}) ${finding.title}: ${reason}`
    ),
  ]

  fs.mkdirSync(desk.saved, {recursive: true})
  fs.writeFileSync(file, `${lines.join('\n\n')}\n`)

  return path.relative(process.cwd(), file)
}

async function post(input: {
  pull: Pull
  desk: Desk
  kept: readonly Settled[]
  notes: readonly string[]
}) {
  const {pull, desk, kept, notes} = input
  const viewer = await gh(root, 'api', 'user', '--jq', '.login')

  const commentOnly =
    viewer.trim() === pull.author.login || pull.state !== 'OPEN'

  const terminal = createInterface({
    input: process.stdin,
    output: process.stdout,
  })

  // Ctrl-C and Ctrl-D would otherwise leave the question waiting forever.
  terminal.once('close', () => process.exit(130))

  async function ask(question: string) {
    return terminal.question(question)
  }

  const findings = await chooseFindings(kept, ask, console.log)

  console.log(`\n${findings.length} of ${kept.length} kept.`)

  const event = await chooseEvent(commentOnly, ask)

  terminal.removeAllListeners('close')
  terminal.close()

  if (event === null) {
    console.log('Nothing was posted.')

    return
  }

  const now = await readPull(root, pull.number)

  if (now.headRefOid !== desk.head) {
    stop(['The PR has new commits, so nothing was posted. Run it again.'])
  }

  const payload = path.join(desk.folder, 'review.json')

  fs.writeFileSync(
    payload,
    JSON.stringify(reviewPayload({head: desk.head, event, findings, notes}))
  )

  const url = await gh(
    root,
    'api',
    `repos/{owner}/{repo}/pulls/${pull.number}/reviews`,
    '--input',
    payload,
    '--jq',
    '.html_url'
  )

  console.log(`Posted: ${url.trim()}`)
}

process.on('SIGINT', () => process.exit(130))

process.on('SIGTERM', () => process.exit(143))

// The terminal was closed.
process.on('SIGHUP', () => process.exit(129))

const {number, draftOnly, skipChecks} = requestOf()

const pull = await readPull(root, number)

step(`#${number}: ${pull.title}`)

const blocker = notReady(await readChecks(root, number))

if (blocker !== null && !skipChecks) {
  stop([blocker, 'Pass --skip-checks to review it anyway.'])
}

const desk = await layOut(pull)

const lenses = lensesFor(desk.files.map(file => file.path))

step(`Reading ${desk.files.length} files through ${lenses.join(', ')}`)

const {raised, unfinished} = await raiseFindings(desk, lenses)

const checked = checkFindings({
  raised,
  files: desk.files,
  ruleText: ruleTextIn(path.join(desk.folder, 'base')),
})

step(`Checking ${checked.kept.length} findings`)

const verification = await verifyFindings(desk, checked.kept)

const settled = settle(checked.kept, verification.verdicts)

const missing = [...unfinished, ...verification.unfinished]

const draft = writeDraft({
  pull,
  desk,
  kept: settled.kept,
  dropped: [...checked.dropped, ...settled.dropped],
  unfinished: missing,
})

console.log(`  ${settled.kept.length} hold up`)

console.log(`Draft: ${draft}`)

for (const {what, reason} of missing) {
  console.log(`${what} didn’t finish: ${reason}. Run it again to retry.`)
}

if (draftOnly) process.exit(missing.length > 0 ? 1 : 0)

await post({
  pull,
  desk,
  kept: settled.kept,
  notes: missing.map(({what}) => `${what} didn’t finish.`),
})
