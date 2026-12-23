import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const made: string[] = []

process.once('exit', () => {
  for (const folder of made) fs.rmSync(folder, {recursive: true, force: true})
})

export function withEmptyHome(env: NodeJS.ProcessEnv = process.env) {
  const home = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'uz-live-home-'))
  )

  made.push(home)

  return {...env, HOME: home}
}
