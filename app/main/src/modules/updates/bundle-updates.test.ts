import type {ProgramTarget} from '@uz/vendor-program'
import type {AddressInfo} from 'node:net'

import {DEV_MANIFEST} from '#modules/vendor-programs/main'
import {UnverifiedUpdate} from '@uz/app-bundle/download'
import {
  publicKeyOf,
  signBytes,
  signManifest,
  verifyBytes,
} from '@uz/app-bundle/signature'
import {SignedManifestSchema} from '@uz/contract/manifest'
import {createHash, generateKeyPairSync} from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import wholeFiles from 'original-fs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {z} from 'zod'

import {bundleUpdates} from './main'

const keys = generateKeyPairSync('ed25519')

const privateKey = keys.privateKey
  .export({type: 'pkcs8', format: 'pem'})
  .toString()

const publicKey = keys.publicKey
  .export({type: 'spki', format: 'der'})
  .toString('base64')

let userData: string
let server: http.Server
let served: Map<string, string | Buffer>
let requests: string[]
let onManifest: () => void

beforeEach(async () => {
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-updates-'))
  served = new Map()
  requests = []
  onManifest = vi.fn<() => void>()
  server = http.createServer((request, response) => {
    const url = request.url ?? ''
    requests.push(url)
    const body = served.get(url)
    response.statusCode = body === undefined ? 404 : 200
    response.end(body)
  })
  await new Promise<void>(resolve => {
    server.listen(0, '127.0.0.1', resolve)
  })
})

afterEach(() => {
  server.close()
  wholeFiles.rmSync(userData, {recursive: true, force: true})
})

function bytesOf(version: string) {
  return Buffer.from(`the bundle ${version}`)
}

function listed(version: string, minShell = 1) {
  const bytes = bytesOf(version)

  return {
    version,
    commit: 'a'.repeat(40),
    minShell,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    size: bytes.length,
    signature: signBytes(bytes, privateKey),
    vendorPrograms: DEV_MANIFEST.vendorPrograms,
    linuxHelpers: DEV_MANIFEST.linuxHelpers,
  }
}

function manifestOf(sequence: number, bundles = [listed('1.1.0')]) {
  return SignedManifestSchema.parse({
    sequence,
    expires: '2020-01-01T00:00:00.000Z',
    bundles,
    shell: {generation: 1, tag: 'shell-1', files: {}},
  })
}

function serve(manifest = manifestOf(2)) {
  const fields = z.record(z.string(), z.json()).parse(manifest)
  served.set('/manifest.json', signManifest(fields, privateKey))

  for (const {version} of manifest.bundles) {
    served.set(`/releases/v${version}/unimatrix-zero.asar`, bytesOf(version))
  }
}

type Options = Parameters<typeof bundleUpdates>[0]

function updates(options: Partial<Options> = {}) {
  const {port} = server.address() as AddressInfo
  const origin = `http://127.0.0.1:${port}`

  return bundleUpdates({
    source: {
      manifestUrl: `${origin}/manifest.json`,
      releasesUrl: `${origin}/releases`,
      publicKey,
    },
    userData,
    version: '1.0.0',
    generation: 1,
    failed: [],
    manifest: null,
    programsFor: () => [],
    onManifest,
    ownDownloads: async () => undefined,
    ...options,
  })
}

function installed() {
  return fs.existsSync(path.join(userData, 'bundles'))
    ? fs.readdirSync(path.join(userData, 'bundles')).toSorted()
    : []
}

describe('finding an update', () => {
  it('finds the newest bundle this shell can run, though the manifest has expired, and downloads nothing', async () => {
    serve(manifestOf(2, [listed('2.0.0', 2), listed('1.2.0'), listed('1.1.0')]))

    expect((await updates().find()).update?.version).toBe('1.2.0')
    expect(requests).toEqual(['/manifest.json'])
  })

  it('finds nothing when this is the newest version, and says why when the newest one can’t run here', async () => {
    serve()

    expect(await updates({version: '1.1.0'}).find()).toEqual({
      update: null,
      blocked: null,
    })
    expect(await updates({failed: ['1.1.0']}).find()).toEqual({
      update: null,
      blocked: 'failed-here',
    })

    serve(manifestOf(2, [listed('2.0.0', 2), listed('1.1.0')]))
    expect(await updates({failed: ['1.1.0']}).find()).toEqual({
      update: null,
      blocked: 'needs-reinstall',
    })
  })

  it('saves a newer manifest for the loader and tells the app', async () => {
    serve()
    await updates({manifest: manifestOf(1)}).find()

    expect(fs.readFileSync(path.join(userData, 'manifest.json'), 'utf8')).toBe(
      served.get('/manifest.json')
    )
    expect(onManifest).toHaveBeenCalledOnce()
  })

  it('keeps the newer manifest it has when the site still serves the one before', async () => {
    serve(manifestOf(2))
    const saved = manifestOf(3, [listed('1.3.0')])

    expect((await updates({manifest: saved}).find()).update?.version).toBe(
      '1.3.0'
    )
    expect(fs.existsSync(path.join(userData, 'manifest.json'))).toBe(false)
  })

  it('refuses a manifest changed after it was signed', async () => {
    serve()
    const text = String(served.get('/manifest.json'))
    served.set('/manifest.json', text.replace('"sequence": 2', '"sequence": 9'))

    await expect(updates().find()).rejects.toThrow(UnverifiedUpdate)
    expect(fs.existsSync(path.join(userData, 'manifest.json'))).toBe(false)
  })
})

it('takes a hotel’s sign-in page for no connection, not a bad manifest', async () => {
  served.set('/manifest.json', '<html>Sign in to the Wi-Fi</html>')

  await expect(updates().find()).rejects.toThrow(SyntaxError)
})

describe('downloading an update', () => {
  const program: ProgramTarget = {
    path: '/nowhere/claude',
    build: {
      url: 'https://example.com/claude',
      sha256: '0'.repeat(64),
      size: bytesOf('1.1.0').length,
    },
  }

  it('puts the bundle in place with its signature only after its vendor programs, counting both', async () => {
    serve()
    let before: string[] = []
    const percents: number[] = []

    const {update: found} = await updates({
      programsFor: () => [program],
      async *getProgram({build: {size}}) {
        before = installed()
        yield {receivedBytes: size / 2, totalBytes: size}
        yield {receivedBytes: size, totalBytes: size}
      },
    }).find()

    await found?.download(percent => percents.push(percent))

    expect(before).toEqual(['1.1.0.download'])
    expect(installed()).toEqual(['1.1.0.asar', '1.1.0.asar.sig'])
    expect([percents[0], ...percents.slice(-2)]).toEqual([50, 75, 100])

    const asar = path.join(userData, 'bundles', '1.1.0.asar')
    expect(
      verifyBytes(
        wholeFiles.readFileSync(asar),
        fs.readFileSync(`${asar}.sig`, 'utf8').trim(),
        publicKeyOf(publicKey)
      )
    ).toBe(true)
  })

  it('leaves nothing for the next launch to run when a vendor program fails', async () => {
    serve()

    const {update: found} = await updates({
      programsFor: () => [program],
      // oxlint-disable-next-line require-yield -- fails before any progress
      async *getProgram() {
        throw new Error('offline')
      },
    }).find()

    await expect(found?.download(() => undefined)).rejects.toThrow('offline')
    expect(installed()).toEqual([])
  })

  it.skipIf(process.platform === 'win32')(
    'waits for the app’s own download of a vendor program instead of getting it a second time',
    async () => {
      serve()
      const bytes = Buffer.from('the program')

      const own: ProgramTarget = {
        path: path.join(userData, 'git'),
        build: {
          url: 'https://example.com/git',
          sha256: createHash('sha256').update(bytes).digest('hex'),
          size: bytes.length,
        },
      }

      const downloading = Promise.withResolvers<void>()
      const programsFor = vi.fn<() => ProgramTarget[]>(() => [own])
      const getProgram = vi.fn<NonNullable<Options['getProgram']>>()

      const {update: found} = await updates({
        ownDownloads: async () => downloading.promise,
        programsFor,
        getProgram,
      }).find()

      const updated = found?.download(() => undefined)

      expect(programsFor).not.toHaveBeenCalled()

      fs.writeFileSync(own.path, bytes, {mode: 0o755})
      downloading.resolve()
      await updated

      expect(getProgram).not.toHaveBeenCalled()
      expect(installed()).toEqual(['1.1.0.asar', '1.1.0.asar.sig'])
    }
  )

  it.skipIf(process.platform === 'win32')(
    'gets a vendor program again that lost its permission to run',
    async () => {
      serve()
      const bytes = Buffer.from('the program')
      served.set('/claude', bytes)
      const {port} = server.address() as AddressInfo

      const broken: ProgramTarget = {
        path: path.join(userData, 'claude'),
        build: {
          url: `http://127.0.0.1:${port}/claude`,
          sha256: createHash('sha256').update(bytes).digest('hex'),
          size: bytes.length,
        },
      }

      fs.writeFileSync(broken.path, bytes, {mode: 0o644})

      const {update: found} = await updates({
        programsFor: () => [broken],
      }).find()

      await found?.download(() => undefined)

      await expect(found?.hasPrograms()).resolves.toBe(true)
    }
  )

  it.each([
    ['whose hash is wrong', {sha256: '0'.repeat(64)}],
    ['signed with another key', {signature: `${'A'.repeat(86)}==`}],
    ['larger than the manifest says', {size: 5}],
  ])('refuses a bundle %s', async (_what, fields) => {
    serve(manifestOf(2, [{...listed('1.1.0'), ...fields}]))
    const {update: found} = await updates().find()

    await expect(found?.download(() => undefined)).rejects.toThrow(
      UnverifiedUpdate
    )
    expect(installed()).toEqual([])
  })

  it('calls a bundle cut short unfinished, not unsafe', async () => {
    serve()
    served.set('/releases/v1.1.0/unimatrix-zero.asar', Buffer.from('the b'))
    const {update: found} = await updates().find()

    await expect(found?.download(() => undefined)).rejects.toThrow(
      'The download was cut short.'
    )
  })
})
