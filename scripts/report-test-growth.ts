import {appendFile} from 'node:fs/promises'

import {netGrowth, testGrowth} from './test-growth.ts'

/** About 1% of the suite: more than a PR's own new behavior usually needs. */
const WARN_AT = 20

const [, , base] = process.argv

if (base === undefined) {
  console.error('Usage: bun run scripts/report-test-growth.ts <base-ref>')
  process.exit(1)
}

const diff = await new Response(
  Bun.spawn(['git', 'diff', '-U0', '-M', '--no-ext-diff', `${base}...HEAD`])
    .stdout
).text()

const growth = testGrowth(diff)
const net = netGrowth(growth)
const {added, removed, newBrowserFiles} = growth

const summary = [
  '### Test suite growth',
  '',
  '| | Added | Removed |',
  '|---|---|---|',
  `| node | ${added.node} | ${removed.node} |`,
  `| Chromium | ${added.browser} | ${removed.browser} |`,
  '',
  `Net: ${net > 0 ? '+' : ''}${net} tests.`,
  ...newBrowserFiles.map(file => `New Chromium test file: \`${file}\``),
].join('\n')

console.log(summary)

if (process.env.GITHUB_STEP_SUMMARY)
  await appendFile(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`)

const rules = 'docs/code-style/testing.md'

if (net >= WARN_AT)
  console.log(
    `::warning::This PR adds ${net} tests. Check each against ${rules}: a break that turns it alone red, kept in the cheapest test that goes red.`
  )

for (const file of newBrowserFiles)
  console.log(
    `::warning file=${file}::A new Chromium test file. Keep each test here that needs a browser, and move the rest to a node test (${rules}).`
  )
