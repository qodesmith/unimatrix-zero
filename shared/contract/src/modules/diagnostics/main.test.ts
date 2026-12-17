import type {DiagnosticEntry} from './main'

import {describe, expect, it} from 'vitest'

import {fingerprintKeyOf, fingerprintOf, renderDiagnostics} from './main'

const FRAME = {
  module: 'main/dist/main.js',
  function: 'readTree',
  line: 3,
  column: 9,
}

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
})
