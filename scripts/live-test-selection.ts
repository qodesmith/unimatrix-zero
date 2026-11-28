import path from 'node:path'
import {z} from 'zod'

import {isRecorder, isRecording, moduleOf} from './recordings.ts'
import {treeOf} from './same-code.ts'

export const TAGGED = /\[records\]|\[dep:/

const RECORDS = '[records]'

const Named = z.looseObject({type: z.literal('Identifier'), name: z.string()})

const Member = z.looseObject({
  type: z.literal('MemberExpression'),
  object: z.unknown(),
})

const Call = z.looseObject({
  type: z.literal('CallExpression'),
  callee: z.unknown(),
})

const CallStatement = z.looseObject({
  type: z.literal('ExpressionStatement'),
  expression: z.looseObject({
    type: z.literal('CallExpression'),
    callee: z.unknown(),
    arguments: z.array(z.unknown()),
  }),
})

const Title = z.looseObject({type: z.literal('Literal'), value: z.string()})

const Nodes = z.array(z.unknown())

const Fields = z.record(z.string(), z.unknown())

export interface LiveTest {
  file: string
  /** Outermost first. */
  describes: string[]
  title: string
  code: string
  outsideTests: string
}

interface LiveTestFile {
  file: string
  before: string | null
  after: string
}

const KINDS = new Map<string, 'test' | 'describe'>([
  ['it', 'test'],
  ['test', 'test'],
  ['describe', 'describe'],
  ['suite', 'describe'],
])

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- a callee is any node of a parsed file
function rootNameOf(callee: unknown): string | null {
  const named = Named.safeParse(callee)

  if (named.success) return named.data.name

  const member = Member.safeParse(callee)

  if (member.success) return rootNameOf(member.data.object)

  const call = Call.safeParse(callee)

  return call.success ? rootNameOf(call.data.callee) : null
}

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- a statement is any node of a parsed file
function blockIn(statement: unknown) {
  const call = CallStatement.safeParse(statement)

  if (!call.success) return null

  const kind = KINDS.get(rootNameOf(call.data.expression.callee) ?? '')

  if (kind === undefined) return null

  const title = Title.safeParse(call.data.expression.arguments[0])

  return {kind, title: title.success ? title.data.value : null}
}

/**
 * A file's tests, and the rest of its code with them taken out. A test or a
 * `describe` whose title isn't a plain string stays in the rest and is counted
 * in `untitled`.
 */
function partsOf(file: string, source: string) {
  const tree = treeOf(file, source)

  if (tree === null) return null

  const tests: Omit<LiveTest, 'outsideTests'>[] = []
  let untitled = 0

  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- a value is any node of a parsed file
  function textWithoutTests(value: unknown, describes: string[]): string {
    const nodes = Nodes.safeParse(value)

    if (nodes.success) {
      const kept = nodes.data.flatMap(node => {
        const block = blockIn(node)

        if (block?.title === null) untitled += 1

        if (block?.kind === 'test' && block.title !== null) {
          tests.push({
            file,
            describes,
            title: block.title,
            code: JSON.stringify(node),
          })

          return []
        }

        return [
          textWithoutTests(
            node,
            block?.kind === 'describe' && block.title !== null
              ? [...describes, block.title]
              : describes
          ),
        ]
      })

      return `[${kept.join(',')}]`
    }

    const fields = Fields.safeParse(value)

    if (!fields.success) return JSON.stringify(value)

    const kept = Object.entries(fields.data).map(
      ([key, field]) =>
        `${JSON.stringify(key)}:${textWithoutTests(field, describes)}`
    )

    return `{${kept.join(',')}}`
  }

  const outsideTests = textWithoutTests(JSON.parse(tree), [])

  return {
    tests: tests.map(test => Object.assign(test, {outsideTests})),
    outsideTests,
    untitled,
  }
}

function identityOf(test: LiveTest) {
  return JSON.stringify([test.describes, test.code])
}

function changedIn(
  {file, before}: LiveTestFile,
  head: {tests: LiveTest[]; outsideTests: string}
) {
  const base = before === null ? null : partsOf(file, before)

  if (base?.outsideTests !== head.outsideTests) return head.tests

  const unchanged = new Set(base.tests.map(identityOf))

  return head.tests.filter(test => !unchanged.has(identityOf(test)))
}

function names(code: string, recording: string) {
  return code.includes(JSON.stringify(path.posix.basename(recording)))
}

function rewrites(test: LiveTest, recording: string) {
  if (path.posix.dirname(test.file) !== moduleOf(recording)) return false

  return (
    names(test.code, recording) ||
    (test.title.includes(RECORDS) && names(test.outsideTests, recording))
  )
}

/**
 * The recordings a narrowed run must rewrite: the ones its tests name, and
 * every one the PR changed, since a hand edit no test names would otherwise
 * pass.
 */
export function recordingsOf(input: {
  tests: LiveTest[]
  recordings: string[]
  changed: string[]
}) {
  return input.recordings.filter(
    recording =>
      input.changed.includes(recording) ||
      input.tests.some(test => rewrites(test, recording))
  )
}

/**
 * The tagged tests a PR that moves no pin must run, and the count of every
 * tagged test at the head.
 */
export function pickLiveTests(input: {
  liveTests: LiveTestFile[]
  changed: string[]
}) {
  const files = input.liveTests.map(liveTest => {
    const head = partsOf(liveTest.file, liveTest.after)

    if (head === null) throw new Error(`${liveTest.file} doesn't parse.`)

    // A run picks a test by its title and its `describe`s' titles, so it would
    // leave this one out and still pass.
    if (head.untitled > 0) {
      throw new Error(
        `${liveTest.file} has a test or a \`describe\` whose title isn't a plain string. Give it one, so a run can pick its tests.`
      )
    }

    const tests = head.tests.filter(test => TAGGED.test(test.title))
    const recorded = tests.filter(test => test.title.includes(RECORDS))
    const module = path.posix.dirname(liveTest.file)

    const touched = input.changed.flatMap(file => {
      if (isRecorder(file)) {
        return path.posix.dirname(file) === module ? recorded : []
      }

      return isRecording(file)
        ? recorded.filter(test => rewrites(test, file))
        : []
    })

    const picked = new Set([...changedIn(liveTest, head), ...touched])

    return {tests, picked: tests.filter(test => picked.has(test))}
  })

  return {
    picked: files.flatMap(file => file.picked),
    total: files.reduce((sum, file) => sum + file.tests.length, 0),
  }
}
