import path from 'node:path'
import {z} from 'zod'

import {isRecorder, isRecording} from './recordings.ts'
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
    arguments: z.tuple(
      [z.looseObject({type: z.literal('Literal'), value: z.string()})],
      z.unknown()
    ),
  }),
})

const Items = z.array(z.unknown())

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

/** `it`, for `it(…)`, `it.skip(…)` and `it.skipIf(…)(…)` alike. */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- a callee is any node of a parsed file
function rootOf(callee: unknown): string | null {
  const named = Named.safeParse(callee)

  if (named.success) return named.data.name

  const member = Member.safeParse(callee)

  if (member.success) return rootOf(member.data.object)

  const call = Call.safeParse(callee)

  return call.success ? rootOf(call.data.callee) : null
}

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- a statement is any node of a parsed file
function titleOf(statement: unknown) {
  const test = TestStatement.safeParse(statement)

  if (!test.success) return null

  const root = rootOf(test.data.expression.callee)

  return root === 'it' || root === 'test'
    ? test.data.expression.arguments[0].value
    : null
}

/**
 * A file's tests, and the rest of its code with them taken out. A test this
 * can't tell apart, such as one whose title isn't a plain string, stays in
 * the rest.
 */
function partsOf(file: string, source: string) {
  const tree = treeOf(file, source)

  if (tree === null) return null

  const tests: LiveTest[] = []

  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- JSON.stringify hands its replacer every value in the tree
  const rest = JSON.stringify(JSON.parse(tree), (_key, value: unknown) => {
    const items = Items.safeParse(value)

    if (!items.success) return value

    return items.data.filter(item => {
      const title = titleOf(item)

      if (title === null) return true

      tests.push({file, title, code: JSON.stringify(item)})

      return false
    })
  })

  return {tests, rest}
}

function changedIn({file, before, after}: LiveTestFile, tests: LiveTest[]) {
  const was = before === null ? null : partsOf(file, before)
  const now = partsOf(file, after)

  if (was === null || was.rest !== now?.rest) return tests

  const known = new Set(was.tests.map(test => `${test.title}\n${test.code}`))

  return tests.filter(test => !known.has(`${test.title}\n${test.code}`))
}

function moduleOf(recording: string) {
  return path.posix.dirname(path.posix.dirname(recording))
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
 * The live tests a PR that moves no pin runs: each tagged test it adds or
 * changes, every tagged test in a file it changes outside any test, and each
 * test that records through a recorder, or into a recording, it changes.
 */
export function selectLiveTests(input: {
  liveTests: LiveTestFile[]
  changed: string[]
}) {
  const files = input.liveTests.map(liveTest => {
    const parts = partsOf(liveTest.file, liveTest.after)
    const tests = (parts?.tests ?? []).filter(test => TAGGED.test(test.title))
    const recorded = tests.filter(test => test.title.includes(RECORDS))
    const module = path.posix.dirname(liveTest.file)

    const touched = input.changed.flatMap(file => {
      if (isRecorder(file)) {
        return path.posix.dirname(file) === module ? recorded : []
      }

      if (!isRecording(file) || moduleOf(file) !== module) return []

      return names(parts?.rest ?? '', file)
        ? recorded
        : recorded.filter(test => names(test.code, file))
    })

    const selected = new Set([...changedIn(liveTest, tests), ...touched])

    return {tests, selected: tests.filter(test => selected.has(test))}
  })

  return {
    selected: files.flatMap(file => file.selected),
    total: files.reduce((sum, file) => sum + file.tests.length, 0),
  }
}
