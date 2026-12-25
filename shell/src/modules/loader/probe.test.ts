import {spawn} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {it} from 'vitest'

const HOLD = `const h=require('fs').openSync(process.argv.at(-1),'r');console.log('held');setTimeout(()=>{},60000)`

function attempt(from: string, to: string) {
  try {
    fs.renameSync(from, to)
    return 'rename worked'
  } catch (error) {
    return `rename failed: ${String(error)}`
  }
}

// Temporary, for #472: which open handles make Windows refuse the rename.
it.runIf(process.platform === 'win32')('probe', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-probe-'))
  const share = (mode: string) => (file: string) =>
    ['powershell', ['-NoProfile', '-Command', `$f=[IO.File]::Open('${file}','Open','Read','${mode}'); 'held'; Start-Sleep 60`]] as const
  const holders = {
    node: (file: string) => ['node', ['-e', HOLD, file]] as const,
    bun: (file: string) => ['bun', ['-e', HOLD, file]] as const,
    'share Read': share('Read'),
    'share ReadWrite': share('ReadWrite'),
    'share ReadWrite,Delete': share('ReadWrite,Delete'),
  }
  for (const [name, holder] of Object.entries(holders)) {
    for (const held of ['target', 'source']) {
      const target = path.join(folder, `${name}-${held}.json`)
      const source = `${target}.incoming`
      fs.writeFileSync(target, 'old')
      fs.writeFileSync(source, 'new')
      const [command, args] = holder(held === 'target' ? target : source)
      const child = spawn(command, [...args], {stdio: ['ignore', 'pipe', 'inherit']})
      const said = await new Promise<string>(resolve => {
        child.stdout.once('data', data => resolve(String(data).trim()))
        child.once('error', error => resolve(String(error)))
        child.once('exit', code => resolve(`exit ${code}`))
      })
      console.log(`PROBE ${name}, ${held} open (${said}): ${attempt(source, target)}`)
      child.kill()
    }
  }
})
