import fs from 'node:fs'
import path from 'node:path'
import {parseArgs} from 'node:util'

import {buildBundle, copySourceMaps} from './bundle'

const {values} = parseArgs({
  options: {
    version: {type: 'string'},
    out: {type: 'string'},
    'source-maps': {type: 'string'},
  },
})

if (values.version === undefined || values.out === undefined) {
  console.error('Give --version and --out.')
  process.exit(1)
}

const out = path.resolve(values.out)
const maps = values['source-maps']

fs.mkdirSync(path.dirname(out), {recursive: true})

await buildBundle(values.version, out)

if (maps !== undefined) copySourceMaps(path.resolve(maps))
