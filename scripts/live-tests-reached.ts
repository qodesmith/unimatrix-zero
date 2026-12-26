import type {Reached} from './changes-since.ts'

import path from 'node:path'
import {createVitest} from 'vitest/node'

const root = process.cwd()

async function liveTestsImporting(file: string) {
  const vitest = await createVitest(
    'test',
    {
      root,
      watch: false,
      project: ['node'],
      reporters: [],
      related: [path.join(root, file)],
      forceRerunTriggers: [],
    },
    {},
    {stdout: process.stderr}
  )

  try {
    const specs = await vitest.getRelevantTestSpecifications(['.live.test.ts'])

    return specs
      .map(spec =>
        path.relative(root, spec.moduleId).split(path.sep).join(path.posix.sep)
      )
      .toSorted()
  } finally {
    await vitest.close()
  }
}

const reached: Reached = []

for (const file of process.argv.slice(2)) {
  reached.push([file, await liveTestsImporting(file)])
}

process.stdout.write(JSON.stringify(reached))
