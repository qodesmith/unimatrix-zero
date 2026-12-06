import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {expect, it} from 'vitest'

import {loginEnvironmentOnce, readLoginEnvironment} from './main'

it.skipIf(process.platform === 'win32')(
  'reads the environment the user’s login shell sets, past whatever their profile prints before it or on exit, values over several lines included',
  async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'uz login env '))
    fs.writeFileSync(
      path.join(home, '.profile'),
      [
        'echo "Welcome back"',
        'export GITHUB_TOKEN=ghp_1',
        'export NOTE="first line',
        'NOT_A_VARIABLE=second line"',
        "trap 'echo Bye' EXIT",
        '',
      ].join('\n')
    )

    const env = await readLoginEnvironment(
      {SHELL: '/bin/sh', HOME: home, PATH: '/usr/bin:/bin'},
      'darwin'
    )

    expect(env).toMatchObject({
      GITHUB_TOKEN: 'ghp_1',
      NOTE: 'first line\nNOT_A_VARIABLE=second line',
      HOME: home,
    })
    expect(env).not.toHaveProperty('NOT_A_VARIABLE')
    expect(JSON.stringify(env)).not.toMatch(/Welcome|Bye/u)
  }
)

it('falls back to the app’s own environment from a shell that won’t start, and on Windows, which runs none', async () => {
  const base = {SHELL: '/no/such/shell', HOME: '/home/sam', TOKEN: 'x'}

  expect(await readLoginEnvironment(base, 'darwin')).toEqual(base)
  expect(
    await readLoginEnvironment({...base, SHELL: '/bin/sh'}, 'win32')
  ).toEqual({...base, SHELL: '/bin/sh'})
})

it('reads it once, however many ask', async () => {
  let reads = 0

  const environment = loginEnvironmentOnce(async () => {
    reads += 1

    return {TOKEN: String(reads)}
  })

  const [first, second] = await Promise.all([environment(), environment()])

  expect([first, second, await environment()]).toEqual([
    {TOKEN: '1'},
    {TOKEN: '1'},
    {TOKEN: '1'},
  ])
})
