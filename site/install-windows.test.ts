import {spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import {describe, expect, it} from 'vitest'
import {z} from 'zod'

const SCRIPT = path.join(import.meta.dirname, 'public/install.ps1')

const FILE = 'unimatrix-zero-win-x64.exe'

const INSTALLER = String.raw`C:\Windows\System32\hostname.exe`

async function install(files: Record<string, string> | null) {
  const server = http.createServer((request, response) => {
    if (request.url === `/shell-3/${FILE}`) {
      response.end(fs.readFileSync(INSTALLER))
    } else if (request.url === '/manifest.json' && files) {
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({shell: {tag: 'shell-3', files}}))
    } else {
      response.statusCode = 404
      response.end()
    }
  })

  await new Promise<void>(resolve => {
    server.listen(0, '127.0.0.1', resolve)
  })

  const {port} = z.object({port: z.number()}).parse(server.address())
  const here = `'http://127.0.0.1:${port}'`

  const script = fs
    .readFileSync(SCRIPT, 'utf8')
    .replace(/\$site = .*/, `$site = ${here}`)
    .replace(/\$releases = .*/, `$releases = ${here}`)

  const child = spawn('powershell', ['-NoProfile', '-Command', script])
  let output = ''

  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8').on('data', (text: string) => {
      output += text
    })
  }

  await new Promise(resolve => {
    child.on('close', resolve)
  })
  server.close()

  // PowerShell wraps a warning at the width of its window.
  return output.replaceAll(/\s+/g, ' ')
}

describe.runIf(process.platform === 'win32')('install.ps1', () => {
  it('runs the installer whose hash the manifest lists', async () => {
    const sha256 = createHash('sha256')
      .update(fs.readFileSync(INSTALLER))
      .digest('hex')

    expect(await install({[FILE]: sha256})).toContain(
      'Unimatrix Zero is installed. Open it from the Start menu.'
    )
  })

  it('never runs a download that doesn’t match', async () => {
    const output = await install({[FILE]: '0'.repeat(64)})

    expect(output).toContain(
      "The download doesn't match the file that was released, so nothing was installed. Try again."
    )
    expect(output).not.toContain('is installed.')
  })

  it.each([
    ['there is no manifest', null],
    ['the installers aren’t out', {}],
  ])('says the app isn’t ready when %s', async (_, files) => {
    expect(await install(files)).toContain(
      "Unimatrix Zero isn't ready to download yet. Try again later."
    )
  })
})
