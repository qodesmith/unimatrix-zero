import type {Chosen} from '#modules/loader/main'
import type {AddressInfo} from 'node:net'

import {recordGood, writeLaunches} from '#modules/launches/main'
import {
  signBytes,
  signManifest,
  TEST_PUBLIC_KEY,
} from '@uz/app-bundle/signature'
import {PlatformSchema} from '@uz/contract/manifest'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import wholeFiles from 'original-fs'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'

import {getFirstBundle} from './main'

const TEST_KEY = fs.readFileSync(
  path.join(import.meta.dirname, '../../../test-key/private.pem'),
  'utf8'
)

const bytes = Buffer.from('the bundle')
const build = {url: 'https://example.com/a', sha256: '0'.repeat(64), size: 1}

const program = {
  version: '1',
  builds: Object.fromEntries(
    PlatformSchema.options.map(platform => [platform, build])
  ),
}

const helper = {
  version: '1',
  builds: {'linux-arm64': build, 'linux-x64': build},
}

const manifest = signManifest(
  {
    sequence: 5,
    expires: '2027-01-01T00:00:00.000Z',
    bundles: [
      {
        version: '1.1.0',
        commit: 'a'.repeat(40),
        minShell: 1,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        size: bytes.length,
        signature: signBytes(bytes, TEST_KEY),
        vendorPrograms: {claude: program, codex: program, git: program},
        linuxHelpers: {bubblewrap: helper, socat: helper},
      },
    ],
    shell: {generation: 1, tag: 'shell-1', files: {}},
  },
  TEST_KEY
)

let userData: string
let bundlesDir: string
let server: http.Server
let answersBundle: boolean
let requests: string[]
let waited: AbortController

beforeEach(async () => {
  vi.spyOn(process.stderr, 'write').mockReturnValue(true)
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-first-'))
  bundlesDir = path.join(userData, 'bundles')
  answersBundle = true
  requests = []
  waited = new AbortController()
  server = http.createServer((request, response) => {
    requests.push(request.url ?? '')

    if (request.url === '/manifest.json') response.end(manifest)
    else if (answersBundle) response.end(bytes)
    else waited.abort()
  })
  await new Promise<void>(resolve => {
    server.listen(0, '127.0.0.1', resolve)
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  server.closeAllConnections()
  server.close()
  wholeFiles.rmSync(userData, {recursive: true, force: true})
})

async function first(signal?: AbortSignal) {
  const {port} = server.address() as AddressInfo
  const origin = `http://127.0.0.1:${port}`

  const chosen: Chosen = {
    asar: path.join(bundlesDir, '1.0.0.asar'),
    bundlesDir,
    info: {version: '1.0.0', commit: 'a'.repeat(40), minShell: 1},
    manifest: null,
    failed: [],
    first: true,
    builtInVersion: '1.0.0',
  }

  return getFirstBundle(chosen, {
    userData,
    generation: 1,
    source: {
      manifestUrl: `${origin}/manifest.json`,
      releasesUrl: `${origin}/releases`,
      publicKey: TEST_PUBLIC_KEY,
    },
    signal,
  })
}

it('gets the newest bundle and its manifest before the first window', async () => {
  expect(await first()).toBe(true)
  expect(wholeFiles.readFileSync(path.join(bundlesDir, '1.1.0.asar'))).toEqual(
    bytes
  )
  expect(fs.readFileSync(path.join(userData, 'manifest.json'), 'utf8')).toBe(
    manifest
  )
})

it('gives up once the wait is over, leaving the built-in copy to run', async () => {
  answersBundle = false

  expect(await first(waited.signal)).toBe(false)
  expect(requests).toEqual([
    '/manifest.json',
    '/releases/v1.1.0/unimatrix-zero.asar',
  ])
  expect(fs.existsSync(path.join(bundlesDir, '1.1.0.asar'))).toBe(false)
})

it('keeps the newer manifest when the site serves an older one', async () => {
  writeLaunches(bundlesDir, {
    good: null,
    trying: null,
    failed: [],
    sequence: 6,
  })

  expect(await first()).toBe(false)
  expect(requests).toEqual(['/manifest.json'])
  expect(fs.existsSync(path.join(userData, 'manifest.json'))).toBe(false)
})

it('asks for nothing once any bundle has opened', async () => {
  recordGood(bundlesDir, '1.0.0')

  expect(await first()).toBe(false)
  expect(requests).toEqual([])
})
