import fs from 'node:fs/promises'
import path from 'node:path'

const BLOCK_BYTES = 512n

/**
 * The space a file or folder takes on disk, where the system reports blocks;
 * a file under several names counts once, and no symlink is followed.
 */
export async function diskUsage(
  target: string,
  seen = new Set<string>()
): Promise<number> {
  const stats = await fs.lstat(target, {bigint: true}).catch(() => null)

  if (!stats) return 0

  const file = `${stats.dev}:${stats.ino}`

  if (seen.has(file)) return 0

  seen.add(file)
  const own = Number(stats.blocks ? stats.blocks * BLOCK_BYTES : stats.size)

  if (!stats.isDirectory()) return own

  const names = await fs.readdir(target).catch(() => [])

  const inside = await Promise.all(
    names.map(async name => diskUsage(path.join(target, name), seen))
  )

  return inside.reduce((sum, bytes) => sum + bytes, own)
}

export async function diskUsageOf(targets: string[]) {
  const seen = new Set<string>()
  let bytes = 0

  for (const target of targets) bytes += await diskUsage(target, seen)

  return bytes
}
