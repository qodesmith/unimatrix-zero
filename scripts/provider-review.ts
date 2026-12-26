import type {Review} from './provider-checks-result.ts'
import type {Entry} from './provider-dependencies.ts'
import type {Pins} from './vendor-pins.ts'

import path from 'node:path'
import {z} from 'zod'

import {claudeAnswer} from './claude-answer.ts'
import {LIST} from './provider-dependencies.ts'
import {INSTALLED_SDK} from './vendor-pins.ts'

export interface Builds {
  pins: Pins
  claudeProgram: string
  codexFolder: string
}

const VERDICTS = [
  'holds',
  'stale on the Provider side',
  'stale on the app side',
  'stale on both sides',
] as const

const Answer = z.object({verdict: z.enum(VERDICTS), evidence: z.string()})

const TOOLS = ['Read', 'Grep', 'Glob', 'Bash(strings:*)', 'Bash(grep:*)']

const TIME_LIMIT_MS = 15 * 60 * 1000

function promptFor(entry: Entry, builds: Builds) {
  const fields = Object.entries(entry.fields).map(
    ([name, value]) => `- **${name}:** ${value}`
  )

  return `You are checking one entry of ${LIST}, the list of places where this app relies on what a vendor program (\`claude\`, Codex's app-server), the Agent SDK or a Model happens to do. Read the top of that file for what each field means.

The entry:

### ${entry.title}
${fields.join('\n')}

Decide whether it still holds, on both sides:

- Provider side: the pinned builds still behave as "Relies on" says. The pins: ${[
    ...builds.pins,
  ]
    .map(([name, version]) => `${name} ${version}`)
    .join(', ')}. The builds:
  - claude: the binary ${builds.claudeProgram} (search it with \`strings <binary> | grep -F <text>\`; a regex over the binary itself runs for hours)
  - the Agent SDK: ${INSTALLED_SDK}
  - the Codex app-server: the folder ${builds.codexFolder}, with the types generated from it in app/provider-host/src/modules/codex-driver/protocol/
- App side: the code in this repo still does what "App side" says, so the entry still describes something.

A live check covers what only running the program can show; you settle what reading can. Call the entry stale only on evidence you found: name the file and what it says. When reading can't settle it, it holds. Give the evidence in a few sentences.`
}

export async function retriedOnce(
  tryOnce: () => Promise<Review>
): Promise<Review> {
  const first = await tryOnce()

  if (first.verdict !== 'not reviewed') return first

  const second = await tryOnce()

  if (second.verdict !== 'not reviewed') return second

  const reasons =
    first.reason === second.reason
      ? first.reason
      : `${first.reason}, then ${second.reason}`

  return {...second, reason: `tried twice: ${reasons}`}
}

async function attempt(
  entry: Entry,
  builds: Builds,
  root: string
): Promise<Review> {
  const outcome = await claudeAnswer({
    prompt: promptFor(entry, builds),
    schema: Answer,
    flags: [
      '--tools',
      'Read,Grep,Glob,Bash',
      '--allowedTools',
      ...TOOLS,
      '--add-dir',
      path.dirname(builds.claudeProgram),
      builds.codexFolder,
    ],
    cwd: root,
    limitMs: TIME_LIMIT_MS,
  })

  if (outcome.kind === 'failed') {
    return {id: entry.id, verdict: 'not reviewed', reason: outcome.reason}
  }

  const {answer} = outcome

  return answer.verdict === 'holds'
    ? {id: entry.id, verdict: 'holds', reason: answer.evidence}
    : {
        id: entry.id,
        verdict: 'stale',
        reason: `${answer.verdict}: ${answer.evidence}`,
      }
}

export async function review(entry: Entry, builds: Builds, root: string) {
  return retriedOnce(async () => attempt(entry, builds, root))
}
