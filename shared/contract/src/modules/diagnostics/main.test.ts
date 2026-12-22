import type {DiagnosticEntry} from './main'

import {describe, expect, it} from 'vitest'

import {fingerprintKeyOf, fingerprintOf, renderDiagnostics} from './main'

const FRAME = {
  module: 'main/dist/main.js',
  function: 'readTree',
  line: 3,
  column: 9,
}

const SETTINGS = {
  canvasOrientation: 'vertical',
  theme: 'hearth',
  themeMode: 'dark',
} as const

const TREE = {
  depth: 2,
  turns: 2,
  forks: 0,
  chatOpen: null,
  linkedFolder: false,
  permissionMode: 'auto',
  skillsOn: 0,
  mcpServersOn: 0,
  pluginsOn: 0,
} as const

function entry(fields: Partial<DiagnosticEntry> = {}): DiagnosticEntry {
  return {
    at: '2026-12-01T10:00:05.000Z',
    launchedAt: '2026-12-01T10:00:00.000Z',
    appVersion: '1.0.0',
    process: 'main',
    provider: null,
    fatal: false,
    exit: null,
    errorClass: 'TypeError',
    code: null,
    causes: [],
    frames: [FRAME],
    lastCommand: null,
    settings: 'not-recorded',
    tree: 'not-recorded',
    ...fields,
  }
}

describe('fingerprintKeyOf', () => {
  it('is our error code when there is one', () => {
    expect(fingerprintKeyOf(entry({code: 'program-wont-start'}))).toBe(
      'program-wont-start'
    )
  })

  it('is the class plus the top frame’s module and function, without its line or column', () => {
    expect(
      fingerprintKeyOf(
        entry({
          frames: [
            {...FRAME, line: 99},
            {...FRAME, function: 'load'},
          ],
        })
      )
    ).toBe('TypeError in main/dist/main.js#readTree')
  })

  it('is how the process exited when no frame of ours is there', () => {
    expect(
      fingerprintKeyOf(
        entry({
          process: 'renderer',
          errorClass: null,
          frames: [],
          exit: {reason: 'crashed', code: 5},
        })
      )
    ).toBe('renderer exited: crashed')
  })

  it('is the class and the process for an error that neither has a frame of ours nor exited', () => {
    expect(fingerprintKeyOf(entry({errorClass: 'NonError', frames: []}))).toBe(
      'NonError in main'
    )
  })
})

describe('fingerprintOf', () => {
  it('hashes the key with FNV-1a, so every release and the relay agree', () => {
    expect(fingerprintOf(entry({code: 'program-wont-start'}))).toBe(
      'fp-d10d94ff'
    )
  })

  it('stays the same for one error under different Trees and Settings, so “already reported” keeps working', () => {
    expect(fingerprintOf(entry({settings: SETTINGS, tree: TREE}))).toBe(
      fingerprintOf(entry())
    )
  })
})

describe('renderDiagnostics', () => {
  const about = {
    appVersion: '1.0.0',
    electronVersion: '45.0.0',
    platform: 'darwin',
    arch: 'arm64',
  } as const

  it('shows seconds since each launch, numbered oldest first, and never a clock time', () => {
    const text = renderDiagnostics(about, [
      entry({
        at: '2026-12-02T09:01:00.000Z',
        launchedAt: '2026-12-02T09:00:00.000Z',
      }),
      entry({
        at: '2026-12-01T10:00:05.000Z',
        launchedAt: '2026-12-01T10:00:00.000Z',
      }),
    ])

    const rendered = JSON.parse(text)

    expect(rendered.entries).toMatchObject([
      {launch: 1, secondsSinceLaunch: 5},
      {launch: 2, secondsSinceLaunch: 60},
    ])
    expect(text).not.toMatch(/2026-/)
  })

  it('gives each entry its fingerprint', () => {
    const rendered = JSON.parse(
      renderDiagnostics(about, [entry({code: 'program-wont-start'})])
    )

    expect(rendered.entries[0].fingerprint).toBe('fp-d10d94ff')
  })

  it('gives each entry the Settings and the Tree’s shape recorded with it', () => {
    const rendered = JSON.parse(
      renderDiagnostics(about, [entry({settings: SETTINGS, tree: TREE})])
    )

    expect(rendered.entries[0]).toMatchObject({settings: SETTINGS, tree: TREE})
  })
})
