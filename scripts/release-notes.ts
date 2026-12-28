import {parseArgs} from 'node:util'

import {stop} from './relay-run.ts'
import {releaseConfig} from './release-config.ts'
import {releaseContext} from './release-context.ts'
import {draftNotes} from './release-notes-draft.ts'

const {values, positionals} = parseArgs({
  allowPositionals: true,
  options: {force: {type: 'boolean', default: false}},
})

const [version = ''] = positionals

if (!/^\d+\.\d+\.\d+$/.test(version)) {
  stop([
    'bun run release:notes 1.8.2          draft release-notes/v1.8.2.md with Claude',
    'bun run release:notes 1.8.2 --force  replace the file that is there',
  ])
}

await draftNotes(releaseContext(releaseConfig), {
  kind: 'notes',
  version,
  force: values.force,
})
