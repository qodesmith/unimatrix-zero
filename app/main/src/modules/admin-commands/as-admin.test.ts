import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {PassThrough} from 'node:stream'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {runAsAdmin} from './as-admin'

const MARK = 'mark-1f0c'

let folder: string

/**
 * Stands in for `sudo`: notes what it was given, asks once on stderr, and runs
 * the command only for the password `right`. `open` runs it without reading
 * the password, as `sudo` does for an account that needs none.
 */
function fakeSudo(kind: 'asks' | 'open') {
  const file = path.join(folder, `sudo-${kind}`)

  const asks = `printf 'Password:' >&2
IFS= read -r password
if [ "$password" != right ]; then
  printf 'Sorry, try again.\\nPassword:\\nsudo: no password was provided\\n' >&2
  exit 1
fi`

  fs.writeFileSync(
    file,
    `#!/bin/sh
printf '%s\\n' "$1 $2 $3" "$PATH" >${JSON.stringify(path.join(folder, 'given'))}
shift 3
${kind === 'asks' ? asks : ''}
exec "$@"
`,
    {mode: 0o755}
  )

  return file
}

function sink() {
  const stream = new PassThrough()
  let text = ''

  stream.on('data', chunk => {
    text += String(chunk)
  })

  return {stream, text: () => text}
}

async function run(
  sudo: string,
  args: string[],
  {password = 'right', cwd = folder} = {}
) {
  const stdout = sink()
  const stderr = sink()

  const result = await runAsAdmin(sudo, {
    args,
    cwd,
    password,
    mark: MARK,
    stdout: stdout.stream,
    stderr: stderr.stream,
  })

  return {result, stdout: stdout.text(), stderr: stderr.text()}
}

beforeEach(() => {
  folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uz-sudo-')))
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe.skipIf(process.platform === 'win32')('running as admin', () => {
  it('gives the command’s output, errors and exit code, in the asking folder, without sudo’s own prompt', async () => {
    const ran = await run(fakeSudo('asks'), [
      'sh',
      '-c',
      'pwd; echo "two words" >&2; exit 7',
    ])

    expect(ran.result).toEqual({started: true, exit: 7})
    expect(ran.stdout).toBe(`${folder}\n`)
    expect(ran.stderr).toBe('two words\n')
  })

  it('tells sudo to read the password from its input and remember nothing, and to look for programs in system folders alone', async () => {
    vi.stubEnv('PATH', `${folder}:${process.env.PATH}`)
    await run(fakeSudo('asks'), ['true'])

    const [flags, programs] = fs
      .readFileSync(path.join(folder, 'given'), 'utf8')
      .split('\n')

    expect(flags).toBe('-S -k --')
    expect(programs?.split(':')).not.toContain(folder)
    expect(programs?.split(':')).toContain('/usr/bin')
  })

  it('reports what sudo said, and runs nothing, for a wrong password', async () => {
    const ran = await run(
      fakeSudo('asks'),
      ['touch', path.join(folder, 'ran')],
      {password: 'wrong'}
    )

    expect(ran.result).toEqual({
      started: false,
      said: expect.stringContaining('Sorry, try again.') as string,
    })
    expect(ran.stderr).toBe('')
    expect(fs.existsSync(path.join(folder, 'ran'))).toBe(false)
  })

  it('gives the command no input, so one that reads can’t get a password sudo never took', async () => {
    const ran = await run(fakeSudo('open'), ['cat'], {password: 'hunter2'})

    expect(ran.result).toEqual({started: true, exit: 0})
    expect(ran.stdout).toBe('')
  })

  it('runs the command to its end when the client stops reading its output', async () => {
    const gone = new PassThrough()

    gone.destroy()

    const result = await runAsAdmin(fakeSudo('asks'), {
      args: ['sh', '-c', 'head -c 1048576 /dev/zero'],
      cwd: folder,
      password: 'right',
      mark: MARK,
      stdout: gone,
      stderr: sink().stream,
    })

    expect(result).toEqual({started: true, exit: 0})
  })

  it('reports that sudo is missing where there is none', async () => {
    const ran = await run(path.join(folder, 'no-sudo'), ['true'])

    expect(ran.result).toEqual({started: false, missing: true})
  })

  it('reports why it couldn’t start, not a missing sudo, when the folder is gone', async () => {
    const ran = await run(fakeSudo('asks'), ['true'], {
      cwd: path.join(folder, 'gone'),
    })

    expect(ran.result).toEqual({started: false, failed: 'ENOENT'})
  })
})
