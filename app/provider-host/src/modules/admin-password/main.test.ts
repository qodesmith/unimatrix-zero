import {expect, it} from 'vitest'

import {askingForPassword} from './main'

it('has the card for a command that runs uz-admin ask for the password too, on macOS and Linux, inside the Sandbox or out', () => {
  for (const command of [
    'uz-admin whoami',
    'cd /tmp && uz-admin whoami',
    'ls; uz-admin id',
    'true |\nuz-admin cat',
  ]) {
    const inside = {kind: 'command', command} as const
    const outside = {...inside, outsideSandbox: true} as const

    expect(askingForPassword(inside, 'darwin')).toEqual({
      ...inside,
      asksAdminPassword: true,
    })
    expect(askingForPassword(outside, 'linux')).toEqual({
      ...outside,
      asksAdminPassword: true,
    })
  }
})

it('asks for no password on Windows, for a command that only mentions uz-admin, even inside quotes, or for a card that isn’t a command', () => {
  const admin = {kind: 'command', command: 'uz-admin whoami'} as const
  const mention = {kind: 'command', command: 'grep uz-admin notes.txt'} as const

  const quoted = {
    kind: 'command',
    command: 'echo "x; uz-admin whoami"',
  } as const

  const host = {kind: 'host', host: 'example.com'} as const

  expect(askingForPassword(admin, 'win32')).toBe(admin)
  expect(askingForPassword(mention, 'darwin')).toBe(mention)
  expect(askingForPassword(quoted, 'darwin')).toBe(quoted)
  expect(askingForPassword(host, 'darwin')).toBe(host)
})
