import type {ReportReader} from '#modules/reports/main'
import type {
  DiagnosticEntry,
  ReportSettings,
  ReportTree,
  StackFrame,
} from '@uz/contract/diagnostics'
import type {AppEvent} from '@uz/contract/events'
import type {Event as ElectronEvent, RenderProcessGoneDetails} from 'electron'

import {fromPartial} from '@total-typescript/shoehorn'
import {DiagnosticsExportSchema} from '@uz/contract/diagnostics'
import {MIB} from '@uz/contract/sizes'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {afterEach, beforeEach, expect, it} from 'vitest'

import {
  RELOAD_GUARD_MS,
  rootsOf,
  startDiagnostics,
  watchRendererCrashes,
} from './main'

let root: string
let folder: string
let clock: Date

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-diagnostics-'))
  folder = path.join(root, 'logs')
  clock = new Date('2026-12-01T09:00:00.000Z')
})

afterEach(() => {
  fs.rmSync(root, {recursive: true, force: true})
})

function launch(appVersion = '1.2.0', roots: string[] = []) {
  return startDiagnostics({
    folder,
    about: {
      appVersion,
      electronVersion: '45.4.1',
      platform: 'darwin',
      arch: 'arm64',
    },
    roots,
    now: () => clock,
  })
}

function exported(diagnostics: ReturnType<typeof launch>) {
  return DiagnosticsExportSchema.parse(JSON.parse(diagnostics.text())).entries
}

const TREE_ID = '0193b3c8-7d1a-7000-8000-000000000001'

const TREE: ReportTree = {
  depth: 4,
  turns: 6,
  forks: 1,
  chatOpen: null,
  linkedFolder: true,
  permissionMode: 'auto',
  skillsOn: 2,
  mcpServersOn: 1,
  pluginsOn: 0,
}

const LIGHT: ReportSettings = {
  canvasOrientation: 'horizontal',
  theme: 'custom',
  themeMode: 'light',
}

/** The database once it's open, holding one Tree. */
function openedReader(overrides: Partial<ReportReader> = {}): ReportReader {
  return {
    settings: () => LIGHT,
    tree: (id, chatOpen) => (id === TREE_ID ? {...TREE, chatOpen} : null),
    ...overrides,
  }
}

const DISK_FULL = {
  provider: 'claude',
  treeId: TREE_ID,
  status: 'failed',
  failure: {code: 'disk-full', message: 'The disk is full.'},
} as const

it('records a launch that never quit cleanly once, as a main crash from that launch’s version, and shows its Band', () => {
  launch('1.2.0')
  clock = new Date('2026-12-02T09:00:00.000Z')

  const next = launch('1.3.0')

  expect(next.crash()).toEqual({process: 'main'})
  expect(exported(next)).toEqual([
    expect.objectContaining({
      appVersion: '1.2.0',
      process: 'main',
      fatal: true,
      exit: {reason: 'unclean-quit', code: null},
    }),
  ])

  next.quitCleanly()
  const after = launch('1.3.0')

  expect(after.crash()).toBeNull()
  expect(exported(after)).toHaveLength(1)
})

const DAY_MS = 24 * 60 * 60 * 1000

function caught(errorClass: string) {
  return {errorClass, causes: [], frames: []}
}

const NO_TREE = {treeId: null, chatOpen: false}

function later(ms: number) {
  clock = new Date(clock.getTime() + ms)
}

it('drops at launch an entry more than 14 days old, and keeps one exactly 14 days old', () => {
  const first = launch()
  first.recordWindowError(caught('RangeError'), NO_TREE)
  later(1)
  first.recordWindowError(caught('TypeError'), NO_TREE)
  first.quitCleanly()
  later(14 * DAY_MS)

  expect(exported(launch()).map(({errorClass}) => errorClass)).toEqual([
    'TypeError',
  ])
})

const LINE_BYTES = 1024

/** An entry an earlier launch wrote, its line padded to `LINE_BYTES`. */
function writtenLine(errorClass: string, at: Date) {
  const entry: DiagnosticEntry = {
    at: at.toISOString(),
    launchedAt: at.toISOString(),
    appVersion: '1.2.0',
    process: 'renderer',
    provider: null,
    fatal: false,
    exit: null,
    code: null,
    ...caught(errorClass),
    lastCommand: null,
    settings: 'not-recorded',
    tree: 'not-recorded',
  }

  for (let count = 1; count <= 30; count += 1) {
    const frames: StackFrame[] = Array.from({length: count}, () => ({
      module: 'main/dist/index.mjs',
      function: 'f',
      line: 1,
      column: 1,
    }))

    let short = LINE_BYTES - `${JSON.stringify({...entry, frames})}\n`.length

    if (short < 0 || short > 99 * count) continue

    for (const frame of frames) {
      const grow = Math.min(short, 99)
      frame.function += 'f'.repeat(grow)
      short -= grow
    }

    return `${JSON.stringify({...entry, frames})}\n`
  }

  throw new Error(`No entry fills ${LINE_BYTES} bytes.`)
}

function writeEntries(count: number) {
  const start = clock.getTime() - DAY_MS

  const lines = Array.from({length: count}, (_, index) =>
    writtenLine(index === 0 ? 'Oldest' : 'Newer', new Date(start + index))
  )

  fs.mkdirSync(folder, {recursive: true})
  fs.writeFileSync(path.join(folder, 'diagnostics.jsonl'), lines.join(''))
}

function fileSize() {
  return fs.statSync(path.join(folder, 'diagnostics.jsonl')).size
}

const FILLS_5_MB = (5 * MIB) / LINE_BYTES

it('keeps at launch every entry when they fill 5 MB exactly', () => {
  writeEntries(FILLS_5_MB)

  const entries = exported(launch())

  expect(entries).toHaveLength(FILLS_5_MB)
  expect(fileSize()).toBe(5 * MIB)
})

const FILLS_4_MB = (4 * MIB) / LINE_BYTES

it('keeps at launch only the newest 4 MB once the entries pass 5 MB', () => {
  writeEntries(FILLS_5_MB + 1)

  const entries = exported(launch())

  expect(entries).toHaveLength(FILLS_4_MB)
  expect(entries[0]?.errorClass).toBe('Newer')
  expect(fileSize()).toBe(4 * MIB)
})

it('keeps only the newest 4 MB when a new entry takes Diagnostics past 5 MB', () => {
  writeEntries(FILLS_5_MB)
  const diagnostics = launch()

  diagnostics.recordWindowError(caught('Newest'), NO_TREE)

  const entries = exported(diagnostics)
  expect(entries[0]?.errorClass).toBe('Newer')
  expect(entries.at(-1)?.errorClass).toBe('Newest')
  expect(fileSize()).toBeLessThanOrEqual(4 * MIB)
})

it('doesn’t trim again on the next entry after a trim down to 4 MB', () => {
  writeEntries(FILLS_5_MB)
  const diagnostics = launch()
  diagnostics.recordWindowError(caught('First'), NO_TREE)
  const trimmed = exported(diagnostics)

  diagnostics.recordWindowError(caught('Second'), NO_TREE)

  const entries = exported(diagnostics)
  expect(entries).toHaveLength(trimmed.length + 1)
  expect(entries[0]).toEqual(trimmed[0])
  expect(entries.at(-1)?.errorClass).toBe('Second')
})

it('leaves out of Export an entry that turned 14 days old while the app stayed open', () => {
  const diagnostics = launch()
  diagnostics.recordWindowError(caught('RangeError'), NO_TREE)
  later(14 * DAY_MS + 1)

  expect(exported(diagnostics)).toEqual([])
})

function watchedWindow() {
  const diagnostics = launch()
  const published: AppEvent[] = []

  const listeners: ((
    event: ElectronEvent,
    details: RenderProcessGoneDetails
  ) => void)[] = []

  let reloads = 0
  const waits: {ms: number; run: () => void}[] = []

  watchRendererCrashes({
    contents: {
      on: (_event, listener) => {
        listeners.push(listener)
      },
      reload: () => {
        reloads += 1
      },
    },
    diagnostics,
    publish: event => {
      published.push(event)
    },
    now: () => clock,
    wait: (ms, run) => {
      waits.push({ms, run})
    },
  })

  return {
    diagnostics,
    published,
    waits,
    gone(reason: RenderProcessGoneDetails['reason'], exitCode = 0) {
      for (const listener of listeners) {
        listener(fromPartial<ElectronEvent>({}), {reason, exitCode})
      }
    },
    reloads: () => reloads,
  }
}

it('records a renderer crash, shows its Band and reloads the window', () => {
  const window = watchedWindow()

  window.gone('crashed', 11)

  expect(exported(window.diagnostics)).toEqual([
    expect.objectContaining({
      process: 'renderer',
      fatal: true,
      exit: {reason: 'crashed', code: 11},
    }),
  ])
  expect(window.diagnostics.crash()).toEqual({process: 'renderer'})
  expect(window.published).toEqual([
    {type: 'CRASH_CHANGED', crash: {process: 'renderer'}},
  ])
  expect(window.reloads()).toBe(1)
})

it('neither records nor reloads a renderer that exited cleanly', () => {
  const window = watchedWindow()

  window.gone('clean-exit')

  expect(exported(window.diagnostics)).toEqual([])
  expect(window.diagnostics.crash()).toBeNull()
  expect(window.reloads()).toBe(0)
})

it('reloads a window that crashes again just under 10 s after its reload only once 10 s more pass, so a crash at load never spins', () => {
  const window = watchedWindow()
  window.gone('crashed')
  later(RELOAD_GUARD_MS - 1)

  window.gone('oom')
  window.gone('oom')

  expect(exported(window.diagnostics)).toHaveLength(3)
  expect(window.reloads()).toBe(1)
  expect(window.waits.map(({ms}) => ms)).toEqual([RELOAD_GUARD_MS])

  window.waits[0]?.run()

  expect(window.reloads()).toBe(2)
})

it('reloads a window at once when it crashes again 10 s after its reload', () => {
  const window = watchedWindow()
  window.gone('crashed')
  later(RELOAD_GUARD_MS)

  window.gone('oom')

  expect(window.reloads()).toBe(2)
  expect(window.waits).toEqual([])
})

it('records an error main threw by its class and main’s own frames, never its message', () => {
  const appFolder = path.join(root, 'Unimatrix Zero', 'app')
  const diagnostics = launch('1.2.0', rootsOf(appFolder))
  const error = new TypeError('Can’t read notes.txt of Ada')
  error.stack = [
    'TypeError: Can’t read notes.txt of Ada',
    `    at saveTree (${pathToFileURL(appFolder).href}/main/dist/index.mjs:10:5)`,
    '    at node:internal/process/task_queues:95:5',
  ].join('\n')

  diagnostics.recordError(error)

  expect(diagnostics.text()).not.toContain('Ada')
  expect(exported(diagnostics)).toEqual([
    expect.objectContaining({
      process: 'main',
      fatal: false,
      errorClass: 'TypeError',
      frames: [
        {
          module: 'main/dist/index.mjs',
          function: 'saveTree',
          line: 10,
          column: 5,
        },
      ],
    }),
  ])
})

it('never throws when it can’t write an entry, since main records its own uncaught errors', () => {
  const diagnostics = launch()
  fs.rmSync(folder, {recursive: true})

  expect(() => diagnostics.recordError(new Error('No space'))).not.toThrow()
})

it('starts with no crash and never throws when its folder can’t be written, so the window still opens', () => {
  fs.writeFileSync(folder, '')

  const diagnostics = launch()

  expect(diagnostics.crash()).toBeNull()
  expect(() => diagnostics.recordError(new Error('No space'))).not.toThrow()
})

it('records a failed Reply’s error code without prompting, and nothing for a Reply stopped with a reason', () => {
  const diagnostics = launch()

  diagnostics.replyFinished({
    provider: 'claude',
    treeId: TREE_ID,
    status: 'failed',
    failure: {code: 'disk-full', message: 'The disk is full.'},
  })
  diagnostics.replyFinished({
    provider: 'chatgpt',
    treeId: TREE_ID,
    status: 'stopped',
    failure: {code: 'provider-removed', message: 'ChatGPT was removed.'},
  })

  expect(exported(diagnostics)).toEqual([
    expect.objectContaining({
      process: 'provider-host',
      provider: 'claude',
      fatal: false,
      code: 'disk-full',
    }),
  ])
})

it('records a Provider host crash with its exit code, leaving the Band to the host’s own status', () => {
  const diagnostics = launch()

  diagnostics.hostCrashed('chatgpt', 134)

  expect(exported(diagnostics)).toEqual([
    expect.objectContaining({
      process: 'provider-host',
      provider: 'chatgpt',
      fatal: true,
      exit: {reason: 'exited', code: 134},
    }),
  ])
  expect(diagnostics.crash()).toBeNull()
})

function unreadable() {
  const diagnostics = launch()
  const file = path.join(folder, 'diagnostics.jsonl')
  fs.rmSync(file)
  fs.mkdirSync(file)

  return diagnostics
}

it('says in plain words to quit and reopen when Diagnostics can’t be read, for Copy and for Export', async () => {
  const diagnostics = unreadable()

  const said =
    'Diagnostics couldn’t be read. Quit Unimatrix Zero, open it again, and try once more.'

  expect(() => diagnostics.text()).toThrow(new Error(said))
  await expect(
    diagnostics.save(path.join(root, 'diagnostics.json'))
  ).rejects.toThrow(new Error(said))
})

it('says in plain words to quit and reopen when Diagnostics can’t be cleared', () => {
  const diagnostics = unreadable()

  expect(() => diagnostics.clear()).toThrow(
    new Error(
      'Diagnostics couldn’t be cleared. Quit Unimatrix Zero, open it again, and try once more.'
    )
  )
})

function recordedParts(diagnostics: ReturnType<typeof launch>) {
  return exported(diagnostics).map(({settings, tree}) => ({settings, tree}))
}

it('records with a failed Reply the Settings and its own Tree’s shape, chat mode unknown', () => {
  const diagnostics = launch()
  diagnostics.readFrom(openedReader())

  diagnostics.replyFinished(DISK_FULL)

  expect(recordedParts(diagnostics)).toEqual([
    {settings: LIGHT, tree: {...TREE, chatOpen: null}},
  ])
})

it('records with a window error the Tree the window had open, and only the Settings with none open or one that’s gone', () => {
  const diagnostics = launch()
  diagnostics.readFrom(openedReader())

  diagnostics.recordWindowError(caught('Open'), {
    treeId: TREE_ID,
    chatOpen: true,
  })
  diagnostics.recordWindowError(caught('NoneOpen'), NO_TREE)
  diagnostics.recordWindowError(caught('Gone'), {
    treeId: '0193b3c8-7d1a-7000-8000-000000000002',
    chatOpen: true,
  })

  expect(recordedParts(diagnostics)).toEqual([
    {settings: LIGHT, tree: {...TREE, chatOpen: true}},
    {settings: LIGHT, tree: 'not-recorded'},
    {settings: LIGHT, tree: 'not-recorded'},
  ])
})

it('records only the Settings with a Provider host crash, a window crash and an error of main’s own', () => {
  const diagnostics = launch()
  diagnostics.readFrom(openedReader())

  diagnostics.hostCrashed('chatgpt', 134)
  diagnostics.rendererCrashed('crashed', 11)
  diagnostics.recordError(new Error('Oops'))

  expect(recordedParts(diagnostics)).toEqual([
    {settings: LIGHT, tree: 'not-recorded'},
    {settings: LIGHT, tree: 'not-recorded'},
    {settings: LIGHT, tree: 'not-recorded'},
  ])
})

it('records with an unclean quit the Settings as last saved before it, not as the next launch finds them', () => {
  let settings = LIGHT
  const first = launch()
  first.readFrom(openedReader({settings: () => settings}))
  settings = {...LIGHT, themeMode: 'dark'}
  first.settingsSaved()

  const next = launch()
  next.readFrom(openedReader())

  expect(recordedParts(next)).toEqual([
    {settings: {...LIGHT, themeMode: 'dark'}, tree: 'not-recorded'},
  ])
})

it('still finds an unclean quit an older version’s launch marker left', () => {
  fs.mkdirSync(folder, {recursive: true})
  fs.writeFileSync(
    path.join(folder, 'launch.json'),
    JSON.stringify({launchedAt: clock.toISOString(), appVersion: '1.1.0'})
  )

  const diagnostics = launch()

  expect(diagnostics.crash()).toEqual({process: 'main'})
  expect(recordedParts(diagnostics)).toEqual([
    {settings: 'not-recorded', tree: 'not-recorded'},
  ])
})

function fails(): never {
  throw new Error('The database is closed')
}

it('still records an error whose Settings or Tree can’t be read, without that part', () => {
  const diagnostics = launch()
  diagnostics.readFrom(openedReader({tree: fails}))
  diagnostics.replyFinished(DISK_FULL)
  diagnostics.readFrom(openedReader({settings: fails}))
  diagnostics.replyFinished(DISK_FULL)

  expect(recordedParts(diagnostics)).toEqual([
    {settings: LIGHT, tree: 'not-recorded'},
    {settings: 'not-recorded', tree: TREE},
  ])
})

it('lists every entry an older version wrote, its Settings and Tree not recorded', () => {
  const written = ['RangeError', 'TypeError'].map((errorClass, index) =>
    JSON.stringify({
      at: new Date(clock.getTime() + index).toISOString(),
      launchedAt: clock.toISOString(),
      appVersion: '1.1.0',
      process: 'renderer',
      provider: null,
      fatal: false,
      exit: null,
      errorClass,
      code: null,
      causes: [],
      frames: [],
      lastCommand: null,
    })
  )

  fs.mkdirSync(folder, {recursive: true})
  fs.writeFileSync(
    path.join(folder, 'diagnostics.jsonl'),
    `${written.join('\n')}\n`
  )

  expect(exported(launch())).toEqual([
    expect.objectContaining({
      errorClass: 'RangeError',
      settings: 'not-recorded',
      tree: 'not-recorded',
    }),
    expect.objectContaining({errorClass: 'TypeError'}),
  ])
})
