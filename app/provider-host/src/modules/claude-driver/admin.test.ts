import {expect, it} from 'vitest'

import {askingForPassword, leftSandbox, sudoLeavesSandbox} from './admin'

const SUDO = {
  kind: 'command',
  command: 'cd /tmp && sudo -A whoami',
  outsideSandbox: true,
} as const

it('has the card that lets a sudo command out of the Sandbox on a Mac ask for the password too', () => {
  expect(askingForPassword(SUDO, 'darwin')).toEqual({
    ...SUDO,
    asksAdminPassword: true,
  })
})

it('asks for no password on another system, for a command inside the Sandbox, or for one that only mentions sudo', () => {
  const inside = {kind: 'command', command: 'sudo -A whoami'} as const
  const mention = {...SUDO, command: 'grep sudo notes.txt'}

  expect(askingForPassword(SUDO, 'linux')).toBe(SUDO)
  expect(askingForPassword(inside, 'darwin')).toBe(inside)
  expect(askingForPassword(mention, 'darwin')).toBe(mention)
})

it('sends a command that runs sudo out of the Sandbox on a Mac, where the Sandbox would refuse it', () => {
  for (const command of [
    'sudo -A whoami',
    'cd /tmp && sudo -A whoami',
    'ls; sudo -A id',
    'true |\nsudo -A cat',
  ]) {
    expect(sudoLeavesSandbox('Bash', {command}, 'darwin')).toBe(true)
  }
})

it('leaves in the Sandbox a command on another system, one that only mentions sudo, and one already let out', () => {
  const sudo = {command: 'sudo -A whoami'}

  expect(sudoLeavesSandbox('Bash', sudo, 'linux')).toBe(false)
  expect(
    sudoLeavesSandbox('Bash', {command: 'grep sudo notes.txt'}, 'darwin')
  ).toBe(false)
  expect(sudoLeavesSandbox('Bash', {command: 'ls'}, 'darwin')).toBe(false)
  expect(sudoLeavesSandbox('Bash', leftSandbox(sudo), 'darwin')).toBe(false)
})
