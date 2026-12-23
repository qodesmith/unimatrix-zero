/**
 * What this machine keeps of each release: its build output, its bundle's
 * source maps, and the record a resume or a clean-up reads.
 */
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {z} from 'zod'

const RECORD = 'release.json'

const ReleaseSchema = z.strictObject({
  tag: z.string(),
  commit: z.string(),
  baseline: z.string().nullable(),
  /** File name to SHA-256. */
  assets: z.record(z.string(), z.string()),
})

const RecordSchema = z.discriminatedUnion('status', [
  ReleaseSchema.extend({
    /**
     * `pushing`: its tag may be on GitHub. `confirmed`: its tag was seen there,
     * so its version is never built again (ADR 0016).
     */
    status: z.enum(['unpushed', 'pushing', 'confirmed']),
  }),
  ReleaseSchema.extend({
    status: z.literal('out'),
    /** The manifest that listed it. */
    sequence: z.int(),
  }),
])

export type KeptRelease = z.infer<typeof RecordSchema>

export function sha256Of(file: string) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

export function hashesIn(folder: string) {
  return Object.fromEntries(
    fs
      .readdirSync(folder)
      .map(name => [name, sha256Of(path.join(folder, name))])
  )
}

export function keptReleases(kept: string) {
  function folderOf(tag: string) {
    return path.join(kept, tag)
  }

  function assetsFolder(tag: string) {
    return path.join(folderOf(tag), 'assets')
  }

  function read(tag: string): KeptRelease | null {
    const file = path.join(folderOf(tag), RECORD)

    return fs.existsSync(file)
      ? RecordSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8')))
      : null
  }

  function all() {
    if (!fs.existsSync(kept)) return []

    return fs.readdirSync(kept).flatMap(tag => read(tag) ?? [])
  }

  return {
    assetsFolder,
    read,

    sourceMaps: (tag: string) => path.join(folderOf(tag), 'source-maps'),

    write(record: KeptRelease) {
      fs.mkdirSync(assetsFolder(record.tag), {recursive: true})
      const file = path.join(folderOf(record.tag), RECORD)
      fs.writeFileSync(`${file}.incoming`, JSON.stringify(record, null, 2))
      fs.renameSync(`${file}.incoming`, file)
    },

    remove(tag: string) {
      fs.rmSync(folderOf(tag), {recursive: true, force: true})
    },

    unfinished: () => all().filter(({status}) => status !== 'out'),

    lastSequence: () =>
      Math.max(
        0,
        ...all().map(record => (record.status === 'out' ? record.sequence : 0))
      ),

    hashes: (tag: string) => hashesIn(assetsFolder(tag)),
  }
}
