import {parseArgs} from 'node:util'

import {stop} from './relay-run.ts'
import {releaseConfig} from './release-config.ts'
import {release} from './release-steps.ts'

const USAGE = [
  'bun run release 1.8.2                  a new version of the app',
  'bun run release 1.0.0 --first-release  the very first one',
  'bun run release shell                  new installers, for the shell in shell/package.json',
  'bun run release --resume v1.8.2        finish a release that stopped after its tag was pushed',
]

function requestOf() {
  const {values, positionals} = parseArgs({
    allowPositionals: true,
    options: {
      'first-release': {type: 'boolean', default: false},
      resume: {type: 'string'},
    },
  })

  const [what] = positionals
  const firstRelease = values['first-release']

  if (values.resume !== undefined && what === undefined && !firstRelease) {
    return {kind: 'resume', tag: values.resume} as const
  }

  if (what === 'shell' && !firstRelease) return {kind: 'shell'} as const

  if (what !== undefined && /^\d+\.\d+\.\d+$/.test(what)) {
    return {kind: 'bundle', version: what, firstRelease} as const
  }

  return stop(USAGE)
}

process.on('SIGINT', () => process.exit(130))

process.on('SIGTERM', () => process.exit(143))

await release(requestOf(), releaseConfig)
