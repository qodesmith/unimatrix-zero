import {expect, it} from 'vitest'

import {withAppSections} from './section'

const folder =
  '/Users/someone/Library/Application Support/Unimatrix Zero/trees/019a2b3c-4d5e-7f60-8a9b-0c1d2e3f4a5b'

it('puts the app’s sections under the System prompt, naming the Tree’s folder and that edits elsewhere are not versioned and shared by every branch', () => {
  const sent = withAppSections('Answer in French.', folder, 'darwin')

  expect(sent.startsWith('Answer in French.\n\n# Your files')).toBe(true)
  expect(sent).toContain(`your working folder, ${folder}.`)
  expect(sent).toMatch(/anywhere else .* is not versioned/)
  expect(sent).toMatch(/every branch .* shares/)
})

it('tells the AI, whatever the System prompt, that the user may have no terminal, to keep their name out of commits, and not to promise work after a sign-in elsewhere', () => {
  for (const systemPrompt of ['', 'Answer in French.']) {
    const sent = withAppSections(systemPrompt, folder, 'darwin')

    expect(sent).toMatch(
      /may not be a developer.*no terminal.*step they can take without a terminal/s
    )
    expect(sent).toMatch(/real name or email unless they say so/)
    expect(sent).toMatch(/Don’t promise .* signs in elsewhere/)
  }
})

it('starts with the files section when there is no System prompt, and keeps the sections before the admin one well under 400 tokens at three characters to a token', () => {
  const sent = withAppSections('', folder, 'darwin')
  const beforeAdmin = sent.slice(0, sent.indexOf('# Admin commands'))

  expect(sent.startsWith('# Your files')).toBe(true)
  expect(beforeAdmin.length / 3).toBeLessThan(400)
})

function adminLinesFor(platform: NodeJS.Platform) {
  const sent = withAppSections('', folder, platform)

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
