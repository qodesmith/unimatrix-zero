import {expect, it} from 'vitest'

import {isSystemSudo, parseProcess} from './processes'

it('reads a process’s parent, its user and its program from a row of ps, spaces in the program’s name and all', () => {
  expect(parseProcess('24258     0 sudo\n')).toEqual({
    parentPid: 24_258,
    userId: 0,
    program: 'sudo',
  })
  expect(parseProcess('    1   501 /Applications/My App/run\n')).toEqual({
    parentPid: 1,
    userId: 501,
    program: '/Applications/My App/run',
  })
})

it('reads nothing from the output of a ps that found no such process', () => {
  expect(parseProcess('')).toBeNull()
})

it('takes for the system’s sudo only a program of that name running as root', () => {
  expect(isSystemSudo({parentPid: 1, userId: 0, program: 'sudo'})).toBe(true)
  expect(
    isSystemSudo({parentPid: 1, userId: 0, program: '/usr/bin/sudo'})
  ).toBe(true)
  expect(isSystemSudo({parentPid: 1, userId: 501, program: 'sudo'})).toBe(false)
  expect(isSystemSudo({parentPid: 1, userId: 0, program: 'login'})).toBe(false)
})
