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

const TestStatement = z.looseObject({
  type: z.literal('ExpressionStatement'),
  expression: z.looseObject({
    type: z.literal('CallExpression'),
    callee: z.unknown(),
    arguments: z.array(z.unknown()),
  }),
})

const Title = z.looseObject({type: z.literal('Literal'), value: z.string()})

const Nodes = z.array(z.unknown())

export interface LiveTest {
  file: string
  title: string
  code: string
}

interface LiveTestFile {
  file: string
  before: string | null
  after: string
}

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- a callee is any node of a parsed file
function firstNameIn(callee: unknown): string | null {
  const named = Named.safeParse(callee)

  if (named.success) return named.data.name

  const member = Member.safeParse(callee)

  if (member.success) return firstNameIn(member.data.object)

  const call = Call.safeParse(callee)

  return call.success ? firstNameIn(call.data.callee) : null
}

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- a statement is any node of a parsed file
function testIn(statement: unknown) {
  const test = TestStatement.safeParse(statement)

  if (!test.success) return null

  // `it`, for `it(…)`, `it.skip(…)` and `it.skipIf(…)(…)` alike.
  const called = firstNameIn(test.data.expression.callee)

  if (called !== 'it' && called !== 'test') return null

  const title = Title.safeParse(test.data.expression.arguments[0])

  return {title: title.success ? title.data.value : null}
}

/**
 * A file's tests, and the rest of its code with them taken out. A test whose
 * title isn't a plain string stays in the rest and is counted in `untitled`.
 */
function partsOf(file: string, source: string) {
  const tree = treeOf(file, source)

  if (tree === null) return null

  const tests: LiveTest[] = []
  let untitled = 0

  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- JSON.stringify hands its replacer every value in the tree
  const rest = JSON.stringify(JSON.parse(tree), (_key, value: unknown) => {
    const nodes = Nodes.safeParse(value)

    if (!nodes.success) return value

    return nodes.data.filter(node => {
      const test = testIn(node)

      if (test === null) return true

      if (test.title === null) {
        untitled += 1

        return true
      }

      tests.push({file, title: test.title, code: JSON.stringify(node)})

      return false
    })
  })

  return {tests, rest, untitled}
}

function changedIn(
  {file, before}: LiveTestFile,
  head: {tests: LiveTest[]; rest: string}
) {
  const base = before === null ? null : partsOf(file, before)

  if (base?.rest !== head.rest) return head.tests

  const unchanged = new Set(base.tests.map(test => test.code))

  return head.tests.filter(test => !unchanged.has(test.code))
}

function names(code: string, recording: string) {
  return code.includes(JSON.stringify(path.posix.basename(recording)))
}

/** The recordings a test in `tests` names, each in the test's own module. */
export function recordingsOf(tests: LiveTest[], recordings: string[]) {
  return recordings.filter(recording =>
    tests.some(
      test =>
        path.posix.dirname(test.file) === moduleOf(recording) &&
        names(test.code, recording)
    )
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

    // A run picks a test by its title, so it would leave this one out and
    // still pass.
    if (head.untitled > 0) {
      throw new Error(
        `${liveTest.file} has a test whose title isn't a plain string. Give it one, so a run can pick it.`
      )
    }

    const tests = head.tests.filter(test => TAGGED.test(test.title))
    const recorded = tests.filter(test => test.title.includes(RECORDS))
    const module = path.posix.dirname(liveTest.file)

    const touched = input.changed.flatMap(file => {
      if (isRecorder(file)) {
        return path.posix.dirname(file) === module ? recorded : []
      }

      if (!isRecording(file) || moduleOf(file) !== module) return []

      return names(head.rest, file)
        ? recorded
        : recorded.filter(test => names(test.code, file))
    })

    const picked = new Set([...changedIn(liveTest, head), ...touched])

    return {tests, picked: tests.filter(test => picked.has(test))}
  })

  return {
    picked: files.flatMap(file => file.picked),
    total: files.reduce((sum, file) => sum + file.tests.length, 0),
  }
}
