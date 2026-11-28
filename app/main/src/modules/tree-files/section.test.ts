import {expect, it} from 'vitest'

import {withAppSections} from './section'

const folder =
  '/Users/someone/Library/Application Support/Unimatrix Zero/trees/019a2b3c-4d5e-7f60-8a9b-0c1d2e3f4a5b'

it('puts the app’s sections under the System prompt, naming the Tree’s folder and that edits elsewhere are not versioned and shared by every branch', () => {
  const sent = withAppSections('Answer in French.', folder)

  expect(sent.startsWith('Answer in French.\n\n# Your files')).toBe(true)
  expect(sent).toContain(`your working folder, ${folder}.`)
  expect(sent).toMatch(/anywhere else .* is not versioned/)
  expect(sent).toMatch(/every branch .* shares/)
})

it('tells the AI, whatever the System prompt, that the user may have no terminal, to keep their name out of commits, and not to promise work after a sign-in elsewhere', () => {
  for (const systemPrompt of ['', 'Answer in French.']) {
    const sent = withAppSections(systemPrompt, folder)

    expect(sent).toMatch(
      /may not be a developer.*no terminal.*step they can take without a terminal/s
    )
    expect(sent).toMatch(/real name or email unless they say so/)
    expect(sent).toMatch(/Don’t promise .* signs in elsewhere/)
  }
})

it('is the whole of what is sent when there is no System prompt, well under 400 tokens at three characters to a token', () => {
  const sent = withAppSections('', folder)

  expect(sent.startsWith('# Your files')).toBe(true)
  expect(sent.length / 3).toBeLessThan(400)
})

function adminLinesFor(
  platform: NodeJS.Platform,
  provider: 'claude' | 'chatgpt',
  permissionMode: 'full-access' | 'supervised'
) {
  const sent = withAppSections('', folder, {platform, provider, permissionMode})

  return sent.slice(sent.indexOf('# Admin commands'))
}

it('tells the AI on a Mac to write `sudo -A`, the only form that reaches the card', () => {
  for (const provider of ['claude', 'chatgpt'] as const) {
    expect(adminLinesFor('darwin', provider, 'full-access')).toContain(
      '`sudo -A <command>`'
    )
  }

  expect(adminLinesFor('darwin', 'claude', 'supervised')).toContain(
    '`sudo -A <command>`'
  )
})

it('tells the AI on Linux to write plain `sudo`, and what to say when it can’t ask', () => {
  const lines = adminLinesFor('linux', 'claude', 'full-access')

  expect(lines).toContain('`sudo <command>`')
  expect(lines).not.toContain('sudo -A')
  expect(lines).toMatch(/needs a terminal.*tell the user so in plain words/)
})

it('tells the AI on Windows to go through the app’s own program', () => {
  const lines = adminLinesFor('win32', 'chatgpt', 'supervised')

  expect(lines).toContain('`uz-admin <command>`')
  expect(lines).not.toContain('sudo')
})

it('tells ChatGPT under a Sandbox mode on a Mac that sudo is blocked, and to point the user at Full access', () => {
  const lines = adminLinesFor('darwin', 'chatgpt', 'supervised')

  expect(lines).not.toContain('sudo -A')
  expect(lines).toMatch(/can’t run in this conversation.*Full access/)
})

it('tells the AI never to ask for the password itself, wherever a command can run', () => {
  for (const platform of ['darwin', 'linux', 'win32'] as const) {
    expect(adminLinesFor(platform, 'claude', 'full-access')).toContain(
      'Never ask the user for a password yourself.'
    )
  }
})

it('tells Claude under a Sandbox mode on a Mac to run sudo outside the Sandbox from the start, and says nothing of it under Full access', () => {
  expect(adminLinesFor('darwin', 'claude', 'supervised')).toMatch(
    /Sandbox blocks `sudo`.*outside the Sandbox from the start/
  )
  expect(adminLinesFor('darwin', 'claude', 'full-access')).not.toContain(
    'Sandbox'
  )
})
