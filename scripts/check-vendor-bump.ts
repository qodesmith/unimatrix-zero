import path from 'node:path'

import {finishCheck} from './finish-check.ts'
import {MANIFEST, unbumpedPrograms} from './vendor-pins.ts'

const root = path.resolve(import.meta.dirname, '..')

finishCheck(
  unbumpedPrograms(await Bun.file(path.join(root, MANIFEST)).text()),
  `${MANIFEST} holds a program the weekly vendor bump doesn’t account for:`,
  'The weekly vendor bump moves every program in the manifest, or names the ticket that will.'
)
