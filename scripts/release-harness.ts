import type {ReleaseConfig} from './release-context.ts'

import path from 'node:path'
import {z} from 'zod'

import {releaseContext} from './release-context.ts'
import {draftNotes} from './release-notes-draft.ts'
import {release, ReleaseRequestSchema} from './release-steps.ts'

const {home, request, manifestUrl, publicKey, generation, minShell} = z
  .object({
    home: z.string(),
    manifestUrl: z.string(),
    publicKey: z.string(),
    generation: z.int(),
    minShell: z.int(),
    request: z.union([
      ReleaseRequestSchema,
      z.strictObject({
        kind: z.literal('notes'),
        version: z.string(),
        force: z.boolean(),
      }),
    ]),
  })
  .parse(JSON.parse(process.argv[2] ?? ''))

const installersFolder = path.join(home, 'installers')

function script(text: string, ...args: string[]) {
  return ['sh', '-euc', text, 'sh', ...args]
}

const config: ReleaseConfig = {
  root: path.join(home, 'repo'),
  kept: path.join(home, 'kept'),
  manifestUrl,
  publicKey,
  generation,
  minShell,
  installersFolder,
  commands: {
    buildBundle: (version, out, maps) =>
      script(
        'echo "app $1" > "$2"; mkdir -p "$3"; echo map > "$3/main.mjs.map"',
        version,
        out,
        maps
      ),
    prepareInstallers: [],
    buildInstallers: builtIn =>
      script(
        'mkdir -p "$1"; cd "$1"; for f in a.dmg b.dmg c.dmg d.exe e.AppImage a.dmg.blockmap; do echo "$f" > "$f"; done; rm -rf "$3"; cp -R "$2" "$3"',
        installersFolder,
        builtIn,
        path.join(home, 'built-in')
      ),
    liveTests: bundle =>
      script(
        'cp "$1" "$2/live-tested"; if [ -e "$2/killed" ]; then kill -9 $PPID; fi; [ ! -e "$2/live-fails" ]',
        bundle,
        home
      ),
  },
}

await (request.kind === 'notes'
  ? draftNotes(releaseContext(config), request)
  : release(request, config))
