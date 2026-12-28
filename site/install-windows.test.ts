import {spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import {describe, expect, it} from 'vitest'
import {z} from 'zod'

// Not in public/ beside the script: Vite publishes every file there.
const SCRIPT = path.join(import.meta.dirname, 'public/install.ps1')

const FILE = 'unimatrix-zero-win-x64.exe'

const INSTALLER = String.raw`C:\Windows\System32\hostname.exe`

// A reworded script would otherwise download and run the real installer.
function replaced(script: string, from: RegExp, to: string) {
  if (!from.test(script)) throw new Error(`install.ps1 has no ${from.source}`)

  return script.replace(from, to)
}

interface Site {
  // What the manifest request answers when there are no files.
  status?: number
  offline?: boolean
  // What the release serves, or null for none.
  installer?: Buffer | string | null
  // PowerShell to run ahead of the script.
  first?: string
}

async function install(
  files: Record<string, string> | null,
  {
    status = 404,
    offline = false,
    installer = fs.readFileSync(INSTALLER),
    first = '',
  }: Site = {}
) {
  const server = http.createServer((request, response) => {
    if (request.url === `/shell-3/${FILE}` && installer !== null) {
      response.end(installer)
    } else if (request.url === '/manifest.json' && files) {
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({shell: {tag: 'shell-3', files}}))
    } else {
      response.statusCode = status
      response.end()
    }
  })

  await new Promise<void>(resolve => {
    server.listen(0, '127.0.0.1', resolve)
  })

  const {port} = z.object({port: z.number()}).parse(server.address())
  const url = `http://127.0.0.1:${port}`

  // Its port then refuses the connection.
  if (offline) server.close()

  let script = fs.readFileSync(SCRIPT, 'utf8')
  script = replaced(script, /\$site = .*/, `$site = '${url}'`)
  script = replaced(script, /\$releases = .*/, `$releases = '${url}'`)

  const child = spawn('powershell', [
    '-NoProfile',
    '-Command',
    `${first}\n${script}`,
  ])

  let output = ''

  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8').on('data', (text: string) => {
      output += text
    })
  }

  await new Promise(resolve => {
    child.on('close', resolve)
  })

  if (!offline) server.close()

  // PowerShell wraps a warning at the width of its window.
  return {output: output.replaceAll(/\s+/g, ' '), url}
}

function listing(installer: Buffer | string) {
  return {[FILE]: createHash('sha256').update(installer).digest('hex')}
}

describe.runIf(process.platform === 'win32')('install.ps1', () => {
  it('runs the installer whose hash the manifest lists', async () => {
    const {output} = await install(listing(fs.readFileSync(INSTALLER)))

    expect(output).toContain(
      'Unimatrix Zero is installed and open. Next time, open it from the Start menu.'
    )
  })

  it('never runs a download that doesn’t match', async () => {
    const {output} = await install({[FILE]: '0'.repeat(64)})

    expect(output).toContain(
      "The download doesn't match the file that was released, so nothing was installed. Try again."
    )
    expect(output).not.toContain('is installed')
  })

  it.each([
    ['there is no manifest', null],
    ['the installers aren’t out', {}],
  ])('says the app isn’t ready when %s', async (_, files) => {
    const {output} = await install(files)

    expect(output).toContain(
      "Unimatrix Zero isn't ready to download yet. Try again later."
    )
  })

  it.each([
    [
      'the site answers with an error',
      {status: 500},
      "unimatrixzero.dev isn't working right now. Try again later.",
    ],
    [
      'the site can’t be reached',
      {offline: true},
      "Couldn't reach unimatrixzero.dev. Check your internet connection, then try again.",
    ],
  ])('says what to do when %s', async (_, site, words) => {
    const {output} = await install(null, site)

    expect(output).toContain(words)
  })

  it('says to try again when the download stops', async () => {
    const {output} = await install(listing('gone'), {installer: null})

    expect(output).toContain(
      'The download stopped before it finished. Try again.'
    )
  })

  it('links the help when Windows won’t open the installer', async () => {
    const broken = 'not a program'
    const {output, url} = await install(listing(broken), {installer: broken})

    expect(output).toContain(
      `Windows didn't open the installer. See ${url}/#windows-wont-open-it`
    )
  })

  it('says to try again when the installer fails', async () => {
    // Run with no arguments, it exits with an error.
    const failing = fs.readFileSync(String.raw`C:\Windows\System32\findstr.exe`)
    const {output} = await install(listing(failing), {installer: failing})

    expect(output).toContain(
      'The installer stopped before it finished. Try again.'
    )
  })

  it('stops before downloading on a PC that restricts PowerShell', async () => {
    const {output, url} = await install(listing('unused'), {
      first:
        "$ExecutionContext.SessionState.LanguageMode = 'ConstrainedLanguage'",
    })

    expect(output).toContain(
      `This PC doesn't let this script run. Download Unimatrix Zero from ${url} instead. If Windows won't open it, see ${url}/#windows-wont-open-it`
    )
    expect(output).not.toContain('Downloading')
  })

  it('sends to the site when anything else goes wrong', async () => {
    // A folder can't be made inside a file.
    const {output, url} = await install(listing('unused'), {
      first: `$env:TEMP = '${INSTALLER}'`,
    })

    expect(output).toContain(
      `Something went wrong, so Unimatrix Zero wasn't installed. Download it from ${url} instead.`
    )
  })
})
