import fs from 'node:fs/promises'

export async function freeOn(folder: string) {
  const {bavail, bsize} = await fs.statfs(folder)

  return bavail * bsize
}
