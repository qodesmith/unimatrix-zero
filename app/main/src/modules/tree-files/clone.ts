import {execFile} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {promisify} from 'node:util'

const run = promisify(execFile)

/** An entry larger than this stays behind when it can't be cloned. */
const COPY_ENTRY_BYTES = 10 * 1024 * 1024

/** All the entries one Working copy gets by copying, when it can't clone. */
const COPY_TOTAL_BYTES = 100 * 1024 * 1024

const COPY_ENTRY_FILES = 1000

export type Cloner = (from: string, to: string) => Promise<boolean>

/**
 * Node never clones on macOS, and `cp -c` falls back to a full copy without a
 * word off APFS, so the volume is checked first.
 */
async function isApfs(folder: string) {
  const {stdout} = await run('/sbin/mount', [])
  const real = fs.realpathSync(folder)

  const mounts = stdout.split('\n').flatMap(line => {
    const found = /^.+ on (.+) \((\w+)/.exec(line)

    return found?.[1] && found[2] ? [{at: found[1], type: found[2]}] : []
  })

  const [holding] = mounts
    .filter(
      ({at}) => real === at || real.startsWith(at === '/' ? '/' : `${at}/`)
    )
    .toSorted((a, b) => b.at.length - a.at.length)

  return holding?.type === 'apfs'
}

/**
 * Linux clones only on some filesystems: one test file tells. It is made in
 * the new folder, on the same device as `from`.
 */
async function linuxClones(folder: string) {
  const probe = path.join(folder, `.uz-clone-test-${process.pid}`)
  const source = path.join(folder, `.uz-clone-source-${process.pid}`)

  try {
    fs.writeFileSync(source, '')
    await fs.promises.copyFile(
      source,
      probe,
      fs.constants.COPYFILE_FICLONE_FORCE
    )

    return true
  } catch {
    return false
  } finally {
    fs.rmSync(source, {force: true})
    fs.rmSync(probe, {force: true})
  }
}

/** Null where this filesystem can't clone from `from` into `to`. */
export async function clonerFor(
  platform: NodeJS.Platform,
  from: string,
  to: string
): Promise<Cloner | null> {
  if (fs.statSync(from).dev !== fs.statSync(to).dev) return null

  if (platform === 'darwin') {
    if (!(await isApfs(to))) return null

    return async (source, target) => {
      await run('/bin/cp', ['-c', '-R', '-P', source, target])

      return true
    }
  }

  if (platform === 'linux' && (await linuxClones(to))) {
    return async (source, target) => {
      await fs.promises.cp(source, target, {
        recursive: true,
        verbatimSymlinks: true,
        mode: fs.constants.COPYFILE_FICLONE_FORCE,
      })

      return true
    }
  }

  return null
}

/** Null once the entry passes either cap. */
function sizeOf(entry: string, budget: {bytes: number; files: number}) {
  const stat = fs.lstatSync(entry)

  if (!stat.isDirectory()) return stat.size > budget.bytes ? null : stat.size

  let bytes = 0
  let files = 0

  for (const child of fs.readdirSync(entry, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!child.isFile()) continue

    files += 1
    bytes += fs.lstatSync(path.join(child.parentPath, child.name)).size

    if (bytes > budget.bytes || files > budget.files) return null
  }

  return bytes
}

/**
 * Each entry comes whole or not at all: half a `node_modules` is worse than
 * none.
 */
export function createCappedCopier(): Cloner {
  let left = COPY_TOTAL_BYTES

  return async (source, target) => {
    const size = sizeOf(source, {
      bytes: Math.min(COPY_ENTRY_BYTES, left),
      files: COPY_ENTRY_FILES,
    })

    if (size === null) return false

    left -= size
    await fs.promises.cp(source, target, {
      recursive: true,
      verbatimSymlinks: true,
    })

    return true
  }
}
