import type {WorkingCopyNotes} from './section'
import type {PermissionMode} from '@uz/contract/permissions'

import {expect, it} from 'vitest'

import {withAppSections} from './section'

const userData = '/Users/someone/Library/Application Support/Unimatrix Zero'
const treeId = '019a2b3c-4d5e-7f60-8a9b-0c1d2e3f4a5b'

const branches = {
  first: `${userData}/trees/${treeId}`,
  others: `${userData}/working-copies/${treeId}`,
}

const first: WorkingCopyNotes = {
  folder: branches.first,
  branches,
  missing: [],
  missingUnknown: false,
  olderSnapshot: false,
  setupFailure: null,
  linkedFolder: null,
  instructions: [],
}

const later: WorkingCopyNotes = {
  ...first,
  folder: `${branches.others}/3f9a01bc`,
}

const onMac = {platform: 'darwin', permissionMode: 'full-access'} as const

function filesOf(sent: string) {
  return sent.slice(0, sent.indexOf('# The user'))
}

it('puts the app’s sections under the System prompt, naming the Working copy and that edits elsewhere are not versioned and shared by every branch', () => {
  const sent = withAppSections('Answer in French.', later, onMac)

  expect(sent.startsWith('Answer in French.\n\n# Your files')).toBe(true)
  expect(sent).toContain(`your working folder, ${later.folder}.`)
  expect(sent).toMatch(/anywhere else .* is not versioned/)
  expect(sent).toMatch(/every branch .* shares/)
})

it.each<[PermissionMode, string]>([
  [
    'full-access',
    'The user’s Permission mode is Full access: your tool calls run without asking, with no Sandbox.',
  ],
  [
    'auto',
    'The user’s Permission mode is Auto: another AI reviews each tool call that would ask the user, and may refuse it. Commands run inside the Sandbox.',
  ],
  [
    'auto-accept-edits',
    'The user’s Permission mode is Auto-accept edits: edits in your working folder and commands inside the Sandbox run without asking, and the user is asked before anything else.',
  ],
  [
    'supervised',
    'The user’s Permission mode is Supervised: reading files and commands that only read run without asking, and the user is asked before every edit and any other command.',
  ],
])(
  'names the Permission mode %s right after the line on files that are not versioned',
  (permissionMode, line) => {
    const files = filesOf(
      withAppSections('', later, {...onMac, permissionMode})
    )

    expect(files).toContain(`shares the one file.\n\n${line}\n\n`)
  }
)

it('says nothing is missing until a Working copy misses files, then names up to four and counts the rest', () => {
  const missing = Array.from(
    {length: 10},
    (_, at) => `pkg${String(at)}/node_modules`
  )

  expect(filesOf(withAppSections('', later, onMac))).not.toMatch(/didn’t come/)

  const two = filesOf(
    withAppSections('', {...later, missing: ['node_modules', '.env']}, onMac)
  )

  expect(two).toContain(
    'Your folder was made from saved files, so these didn’t come: node_modules, .env. If they’re still missing when you need them, reinstall or rebuild them.'
  )

  const ten = filesOf(withAppSections('', {...later, missing}, onMac))

  expect(ten).toContain(`${missing.slice(0, 4).join(', ')} and 6 more.`)
  expect(ten).not.toContain('pkg4/')
})

it('says files the saved files leave out may not have come only when a Working copy can’t tell which, and to check before reinstalling', () => {
  expect(filesOf(withAppSections('', later, onMac))).not.toMatch(
    /may not have come/
  )

  const unknown = filesOf(
    withAppSections('', {...later, missingUnknown: true}, onMac)
  )

  expect(unknown).toContain(
    'Your folder was made from saved files, so files those leave out, such as node_modules or .env, may not have come. If they’re still missing when you need them, reinstall or rebuild them.'
  )
})

it('says the Setup command failed when the folder was made, only once it has failed', () => {
  expect(filesOf(withAppSections('', later, onMac))).not.toMatch(
    /setup command/
  )

  const failed = filesOf(
    withAppSections(
      '',
      {...later, setupFailure: 'exit code 3, ending “no such tool”'},
      onMac
    )
  )

  expect(failed).toContain(
    'When this folder was made, the user’s setup command for new folders failed: exit code 3, ending “no such tool”'
  )
})

it('tells the AI, whatever the System prompt, that the user may have no terminal, to keep their name out of commits, and not to promise work after a sign-in elsewhere', () => {
  for (const systemPrompt of ['', 'Answer in French.']) {
    const sent = withAppSections(systemPrompt, first, onMac)

    expect(sent).toMatch(
      /may not be a developer.*no terminal.*step they can take without a terminal/s
    )
    expect(sent).toMatch(/real name or email unless they say so/)
    expect(sent).toMatch(/Don’t promise .* signs in elsewhere/)
  }
})

it('starts with the files section when there is no System prompt', () => {
  const sent = withAppSections('', later, onMac)

  expect(sent.startsWith('# Your files')).toBe(true)
})

function adminLinesFor(platform: NodeJS.Platform) {
  const sent = withAppSections('', first, {...onMac, platform})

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
