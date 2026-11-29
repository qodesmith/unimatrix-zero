import type {WorkingFolder} from './section'

import {expect, it} from 'vitest'

import {withAppSections} from './section'

const userData = '/Users/someone/Library/Application Support/Unimatrix Zero'
const treeId = '019a2b3c-4d5e-7f60-8a9b-0c1d2e3f4a5b'

const branches = {
  treeFolder: `${userData}/trees/${treeId}`,
  workingCopies: `${userData}/working-copies/${treeId}`,
}

const first: WorkingFolder = {
  folder: branches.treeFolder,
  branches,
  missing: [],
  setupFailure: null,
}

const later: WorkingFolder = {
  ...first,
  folder: `${branches.workingCopies}/3f9a01bc`,
}

function filesOf(sent: string) {
  return sent.slice(0, sent.indexOf('# The user'))
}

it('puts the app’s sections under the System prompt, naming the Working copy and that edits elsewhere are not versioned and shared by every branch', () => {
  const sent = withAppSections('Answer in French.', later, 'darwin')

  expect(sent.startsWith('Answer in French.\n\n# Your files')).toBe(true)
  expect(sent).toContain(`your working folder, ${later.folder}.`)
  expect(sent).toMatch(/anywhere else .* is not versioned/)
  expect(sent).toMatch(/every branch .* shares/)
})

it('gives the AI the other Branches’ folders to read and never change, leaving out its own Tree folder when it works there', () => {
  const fromLater = filesOf(withAppSections('', later, 'darwin'))
  const fromFirst = filesOf(withAppSections('', first, 'darwin'))

  expect(fromLater).toContain(
    `${branches.treeFolder} and the others inside ${branches.workingCopies}.`
  )
  expect(fromFirst).toContain(`: the folders inside ${branches.workingCopies}.`)
  expect(fromFirst).not.toContain(`${branches.treeFolder} and`)

  for (const sent of [fromLater, fromFirst]) {
    expect(sent).toMatch(/Read them to combine work, but write only in yours/)
  }
})

it('says nothing is missing until a Working copy misses files, then names up to four and counts the rest', () => {
  const missing = Array.from(
    {length: 10},
    (_, at) => `pkg${String(at)}/node_modules`
  )

  expect(filesOf(withAppSections('', later, 'darwin'))).not.toMatch(
    /didn’t come/
  )

  const two = filesOf(
    withAppSections('', {...later, missing: ['node_modules', '.env']}, 'darwin')
  )

  expect(two).toContain('didn’t come: node_modules, .env.')

  const ten = filesOf(withAppSections('', {...later, missing}, 'darwin'))

  expect(ten).toContain(`${missing.slice(0, 4).join(', ')} and 6 more.`)
  expect(ten).not.toContain('pkg4/')
})

it('tells the AI the user’s Setup command failed, with what it said', () => {
  const sent = filesOf(
    withAppSections('', {...later, setupFailure: 'exit code 1'}, 'darwin')
  )

  expect(sent).toContain(
    'setup command for new folders failed here: exit code 1'
  )
  expect(filesOf(withAppSections('', later, 'darwin'))).not.toMatch(
    /setup command/
  )
})

it('tells the AI, whatever the System prompt, that the user may have no terminal, to keep their name out of commits, and not to promise work after a sign-in elsewhere', () => {
  for (const systemPrompt of ['', 'Answer in French.']) {
    const sent = withAppSections(systemPrompt, first, 'darwin')

    expect(sent).toMatch(
      /may not be a developer.*no terminal.*step they can take without a terminal/s
    )
    expect(sent).toMatch(/real name or email unless they say so/)
    expect(sent).toMatch(/Don’t promise .* signs in elsewhere/)
  }
})

it('starts with the files section when there is no System prompt, and keeps it under 400 tokens at three characters to a token with files missing and a failed Setup command', () => {
  const sent = withAppSections(
    '',
    {
      ...later,
      missing: ['node_modules', '.venv', '.env', 'dist', 'build'],
      setupFailure: `exit code 127, ending “…${'x'.repeat(80)}”`,
    },
    'darwin'
  )

  expect(sent.startsWith('# Your files')).toBe(true)
  expect(filesOf(sent).length / 3).toBeLessThan(400)
})

function adminLinesFor(platform: NodeJS.Platform) {
  const sent = withAppSections('', first, platform)

  return sent.slice(sent.indexOf('# Admin commands'))
}

it('tells the AI on every system to go through the app’s own program, never to ask for the password itself, and not to retry a No', () => {
  for (const platform of ['darwin', 'linux', 'win32'] as const) {
    const lines = adminLinesFor(platform)

    expect(lines).toContain('`uz-admin <command>`')
    expect(lines).toContain('Never ask the user for a password yourself.')
    expect(lines).toMatch(/a No fails the command: don’t run it again/)
  }
})

it('tells the AI on every system to keep waiting while the user answers, since a Reply that ends first leaves the command with nobody to hear it', () => {
  for (const platform of ['darwin', 'linux', 'win32'] as const) {
    const lines = adminLinesFor(platform)

    expect(lines).toMatch(/timeout of at least five minutes/)
    expect(lines).toMatch(/keep waiting for it: don’t end your reply/)
  }
})

it('tells the AI on macOS and Linux that sudo fails, alone or inside a script, and that the command gets no input', () => {
  for (const platform of ['darwin', 'linux'] as const) {
    const lines = adminLinesFor(platform)

    expect(lines).toMatch(/`sudo` fails here.*a script that runs `sudo` inside/)
    expect(lines).toMatch(/gets no input/)
    expect(lines).toMatch(/type their computer’s password/)
  }
})

it('tells the AI on Windows that Windows asks next, that a program outside Windows’ own folders needs its full path, and nothing about sudo or a password typed in the app', () => {
  const lines = adminLinesFor('win32')

  expect(lines).toMatch(/only in Windows’ own folders.*by its full path/)

  expect(lines).toMatch(/then Windows asks them to allow it/)
  expect(lines).not.toContain('sudo')
  expect(lines).not.toContain('type their computer’s password')
})
