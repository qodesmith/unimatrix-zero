const TEST_FILE = /\.test\.tsx?$/

const TEST_DECLARATION = /^\s*(?:it|test)(?:\.\w+)*\s*[(`]/

const DIFF_PATH = /^(?:---|\+\+\+) (?:[ab]\/)?(.+)$/

const NO_FILE = '/dev/null'

export type TestKind = 'browser' | 'node'

export interface TestGrowth {
  added: Record<TestKind, number>
  removed: Record<TestKind, number>
  newBrowserFiles: string[]
}

export function kindOf(file: string): TestKind {
  const renderer = file.startsWith('app/renderer/') && file.endsWith('.tsx')

  return renderer || file.endsWith('.browser.test.ts') ? 'browser' : 'node'
}

/**
 * Counts `it` and `test` calls in a `git diff -U0`; a moved test counts as one
 * removed and one added.
 */
export function testGrowth(diff: string): TestGrowth {
  const growth: TestGrowth = {
    added: {browser: 0, node: 0},
    removed: {browser: 0, node: 0},
    newBrowserFiles: [],
  }

  let oldFile = NO_FILE
  let file = NO_FILE

  for (const line of diff.split('\n')) {
    const header = DIFF_PATH.exec(line)?.[1]

    if (header !== undefined && line.startsWith('---')) {
      oldFile = header
    } else if (header === undefined) {
      const [sign] = line
      const body = line.slice(1)

      if (!TEST_FILE.test(file) || !TEST_DECLARATION.test(body)) continue

      if (sign === '+') growth.added[kindOf(file)]++
      else if (sign === '-') growth.removed[kindOf(file)]++
    } else {
      file = header === NO_FILE ? oldFile : header

      const created = oldFile === NO_FILE && header !== NO_FILE

      if (created && TEST_FILE.test(file) && kindOf(file) === 'browser')
        growth.newBrowserFiles.push(file)
    }
  }

  return growth
}

export function netGrowth(growth: TestGrowth) {
  const {added, removed} = growth

  return added.browser + added.node - removed.browser - removed.node
}
