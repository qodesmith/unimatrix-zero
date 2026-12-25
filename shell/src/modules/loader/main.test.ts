import type {BundleInfo} from '@uz/contract/manifest'

import {
  readLaunches,
  recordGood,
  recordMigrating,
  recordTrying,
} from '#modules/launches/main'
import {
  publicKeyOf,
  RELEASE_PUBLIC_KEY,
  signBytes,
  signManifest,
  TEST_PUBLIC_KEY,
} from '#modules/signature/main'
import {createPackage} from '@electron/asar'
import {generateKeyPairSync} from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import wholeFiles from 'original-fs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {chooseBundle} from './main'

const TEST_KEY = fs.readFileSync(
  path.join(import.meta.dirname, '../../../test-key/private.pem'),
  'utf8'
)

const key = publicKeyOf(TEST_PUBLIC_KEY)

let folder: string
let userData: string
let builtIn: string
let bundles: string

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-loader-'))
  userData = path.join(folder, 'user-data')
  builtIn = path.join(folder, 'resources', 'bundle')
  bundles = path.join(userData, 'bundles')
  fs.mkdirSync(builtIn, {recursive: true})
})

afterEach(() => {
  // Electron keeps every `.asar` it has read open until the process exits, and
  // Windows won't remove an open file: the temp folder outlives the test there.
  if (process.platform !== 'win32') {
    wholeFiles.rmSync(folder, {recursive: true, force: true})
  }
})

function infoOf(version: string, minShell = 1): BundleInfo {
  return {version, commit: 'a'.repeat(40), minShell}
}

async function packed(info: BundleInfo) {
  const stage = fs.mkdtempSync(path.join(folder, 'stage-'))
  fs.writeFileSync(path.join(stage, 'bundle.json'), JSON.stringify(info))
  const file = `${stage}.pack`
  await createPackage(stage, file)

  return wholeFiles.readFileSync(file)
}

async function shipBuiltIn(info: BundleInfo, privateKey = TEST_KEY) {
  const bytes = await packed(info)
  wholeFiles.writeFileSync(path.join(builtIn, 'app.uzbundle'), bytes)
  fs.writeFileSync(
    path.join(builtIn, 'app.uzbundle.sig'),
    signBytes(bytes, privateKey)
  )
  fs.writeFileSync(path.join(builtIn, 'bundle.json'), JSON.stringify(info))
}

async function downloaded(info: BundleInfo, privateKey = TEST_KEY) {
  const bytes = await packed(info)
  const asar = path.join(bundles, `${info.version}.asar`)
  fs.mkdirSync(bundles, {recursive: true})
  wholeFiles.writeFileSync(asar, bytes)
  fs.writeFileSync(`${asar}.sig`, signBytes(bytes, privateKey))

  return asar
}

function swapped(version: string): BundleInfo {
  return {...infoOf(version), commit: 'b'.repeat(40)}
}

function manifest(sequence: number, privateKey = TEST_KEY) {
  return signManifest({sequence, note: `sequence ${sequence}`}, privateKey)
}

function choose(generation = 1) {
  return chooseBundle({userData, builtIn, key, generation})
}

function otherKey() {
  return generateKeyPairSync('ed25519')
    .privateKey.export({type: 'pkcs8', format: 'pem'})
    .toString()
}

describe('the bundle it runs', () => {
  it('installs the built-in copy on a first launch and runs it', async () => {
    await shipBuiltIn(infoOf('1.0.0'))

    const chosen = choose()

    expect(chosen?.info.version).toBe('1.0.0')
    expect(chosen?.asar).toBe(path.join(bundles, '1.0.0.asar'))
    expect(chosen?.first).toBe(true)
    expect(choose()?.first).toBe(false)
  })

  it('runs the newest bundle this shell can run', async () => {
    await shipBuiltIn(infoOf('1.0.0'))
    await downloaded(infoOf('1.2.0'))
    await downloaded(infoOf('1.10.0'))
    await downloaded(infoOf('2.0.0', 2))

    expect(choose()?.info.version).toBe('1.10.0')
  })

  it('a shell that trusts the release key refuses a bundle signed with the test key', async () => {
    await shipBuiltIn(infoOf('1.0.0'))

    expect(
      chooseBundle({
        userData,
        builtIn,
        key: publicKeyOf(RELEASE_PUBLIC_KEY),
        generation: 1,
      })
    ).toBeNull()
    expect(
      fs.readdirSync(bundles).filter(name => name.endsWith('.asar'))
    ).toEqual([])
  })

  it('never runs a bundle whose bytes changed after signing: not the newest, the last good one or the built-in copy', async () => {
    await shipBuiltIn(infoOf('1.0.0'))
    const good = await downloaded(infoOf('1.1.0'))
    recordGood(bundles, '1.1.0')
    const newest = await downloaded(infoOf('1.2.0'))
    wholeFiles.writeFileSync(newest, await packed(swapped('1.2.0')))

    expect(choose()?.info.version).toBe('1.1.0')

    wholeFiles.writeFileSync(good, await packed(swapped('1.1.0')))

    expect(choose()?.info.version).toBe('1.0.0')

    const installed = path.join(bundles, '1.0.0.asar')
    wholeFiles.writeFileSync(installed, await packed(swapped('1.0.0')))

    expect(choose()?.info).toEqual(infoOf('1.0.0'))

    wholeFiles.writeFileSync(installed, await packed(swapped('1.0.0')))
    wholeFiles.writeFileSync(
      path.join(builtIn, 'app.uzbundle'),
      await packed(swapped('1.0.0'))
    )

    expect(choose()).toBeNull()
  })

  it('refuses a bundle whose file name says another version than it signed', async () => {
    await shipBuiltIn(infoOf('1.0.0'))
    const asar = await downloaded(infoOf('1.0.1'))
    wholeFiles.renameSync(asar, path.join(bundles, '9.0.0.asar'))
    fs.renameSync(`${asar}.sig`, path.join(bundles, '9.0.0.asar.sig'))

    expect(choose()?.info.version).toBe('1.0.0')
  })
})

describe('a bundle that never gets to good', () => {
  it('rolls back to the last good bundle and puts the database back', async () => {
    await shipBuiltIn(infoOf('1.0.0'))
    choose()
    recordGood(bundles, '1.0.0')
    const database = path.join(userData, 'data', 'unimatrix.sqlite')
    const backup = path.join(userData, 'data', 'backups', 'unimatrix-1.sqlite')
    fs.mkdirSync(path.dirname(backup), {recursive: true})
    fs.writeFileSync(backup, 'before 1.1.0 migrated')
    await downloaded(infoOf('1.1.0'))

    expect(choose()?.info.version).toBe('1.1.0')

    recordTrying(bundles, '1.1.0')
    recordMigrating(bundles, '1.1.0', {file: database, backup})
    fs.writeFileSync(database, 'migrated by 1.1.0')
    fs.writeFileSync(`${database}-wal`, 'migrated by 1.1.0')

    expect(choose()?.info.version).toBe('1.0.0')
    expect(fs.readFileSync(database, 'utf8')).toBe('before 1.1.0 migrated')
    expect(fs.existsSync(`${database}-wal`)).toBe(false)
    expect(choose()?.info.version).toBe('1.0.0')
  })

  it('keeps the database when its backup is gone, and still runs the last good bundle', async () => {
    await shipBuiltIn(infoOf('1.0.0'))
    choose()
    recordGood(bundles, '1.0.0')
    const database = path.join(userData, 'data', 'unimatrix.sqlite')
    const backup = path.join(userData, 'data', 'backups', 'unimatrix-1.sqlite')
    await downloaded(infoOf('1.1.0'))
    recordTrying(bundles, '1.1.0')
    recordMigrating(bundles, '1.1.0', {file: database, backup})
    fs.mkdirSync(path.dirname(database), {recursive: true})
    fs.writeFileSync(database, 'migrated by 1.1.0')

    expect(choose()?.info.version).toBe('1.0.0')
    expect(fs.readFileSync(database, 'utf8')).toBe('migrated by 1.1.0')
    expect(choose()?.info.version).toBe('1.0.0')
  })

  it('stays good once it got there', async () => {
    await shipBuiltIn(infoOf('1.0.0'))
    await downloaded(infoOf('1.1.0'))
    recordTrying(bundles, '1.1.0')
    recordGood(bundles, '1.1.0')

    expect(choose()?.info.version).toBe('1.1.0')
    expect(readLaunches(bundles)?.failed).toEqual([])
  })

  it('still runs the built-in copy when it is all there is', async () => {
    await shipBuiltIn(infoOf('1.0.0'))
    choose()
    recordTrying(bundles, '1.0.0')

    expect(choose()?.info.version).toBe('1.0.0')
  })
})

function nothingHeld() {}

let letGo = nothingHeld

/** Only Windows refuses to rename over an open file, so elsewhere it's faked. */
function hold(file: string) {
  if (process.platform === 'win32') {
    const handle = fs.openSync(file, 'r')

    letGo = () => {
      fs.closeSync(handle)
      letGo = nothingHeld
    }

    return
  }

  const rename = fs.renameSync

  const refusing = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
    if (to === file) {
      throw Object.assign(new Error('EPERM'), {code: 'EPERM'})
    }

    rename(from, to)
  })

  letGo = () => {
    refusing.mockRestore()
    letGo = nothingHeld
  }
}

function letGoAfterOneTry() {
  vi.mocked(Atomics.wait).mockImplementation(() => {
    letGo()

    return 'timed-out'
  })
}

/** The returned check throws on its first call for `file`, as a scan would. */
function busyOnce(file: string) {
  let busy = true

  return (opened: fs.PathOrFileDescriptor | fs.PathLike) => {
    if (busy && opened === file) {
      busy = false

      throw Object.assign(new Error('EBUSY'), {code: 'EBUSY'})
    }
  }
}

function launchesFile() {
  return path.join(bundles, 'launches.json')
}

function databaseFile() {
  return path.join(userData, 'data', 'unimatrix.sqlite')
}

async function updateDownloaded() {
  await shipBuiltIn(infoOf('1.0.0'))
  choose()
  recordGood(bundles, '1.0.0')
  await downloaded(infoOf('1.1.0'))
  choose()
}

function updateMigrates() {
  const backup = path.join(userData, 'data', 'backups', 'unimatrix-1.sqlite')
  fs.mkdirSync(path.dirname(backup), {recursive: true})
  fs.writeFileSync(backup, 'before 1.1.0 migrated')
  recordTrying(bundles, '1.1.0')
  recordMigrating(bundles, '1.1.0', {file: databaseFile(), backup})
  fs.writeFileSync(databaseFile(), 'migrated by 1.1.0')
}

describe('a file another program holds open', () => {
  beforeEach(() => {
    vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    vi.spyOn(Atomics, 'wait').mockReturnValue('timed-out')
  })

  afterEach(() => {
    letGo()
    vi.restoreAllMocks()
  })

  it('marks the version good once launches.json is let go', async () => {
    await updateDownloaded()
    updateMigrates()
    hold(launchesFile())
    letGoAfterOneTry()

    recordGood(bundles, '1.1.0')

    expect(JSON.parse(fs.readFileSync(launchesFile(), 'utf8'))).toMatchObject({
      good: '1.1.0',
      trying: null,
    })
  })

  it('reads launches.json again when the first read finds it busy', async () => {
    await updateDownloaded()
    const refuse = busyOnce(launchesFile())
    const read = fs.readFileSync
    vi.spyOn(fs, 'readFileSync').mockImplementation(file => {
      refuse(file)

      return read(file, 'utf8')
    })

    expect(readLaunches(bundles)?.good).toBe('1.0.0')
  })

  it('writes the record again when the first write finds its file busy', async () => {
    await updateDownloaded()
    const refuse = busyOnce(`${launchesFile()}.part`)
    const write = fs.writeFileSync
    vi.spyOn(fs, 'writeFileSync').mockImplementation((file, data) => {
      refuse(file)
      write(file, data)
    })

    recordGood(bundles, '1.1.0')

    expect(readLaunches(bundles)?.good).toBe('1.1.0')
  })

  it('moves the written record again when the first move finds it busy', async () => {
    await updateDownloaded()
    const refuse = busyOnce(`${launchesFile()}.part`)
    const rename = fs.renameSync
    vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      refuse(from)
      rename(from, to)
    })

    recordGood(bundles, '1.1.0')

    expect(readLaunches(bundles)?.good).toBe('1.1.0')
  })

  it('copies the backup again when the first copy finds it busy', async () => {
    await updateDownloaded()
    updateMigrates()
    const refuse = busyOnce(`${databaseFile()}.incoming`)
    const copy = fs.copyFileSync
    vi.spyOn(fs, 'copyFileSync').mockImplementation((from, to) => {
      refuse(to)
      copy(from, to)
    })

    choose()

    expect(fs.readFileSync(databaseFile(), 'utf8')).toBe(
      'before 1.1.0 migrated'
    )
  })

  it("removes the database's WAL again when the first try finds it busy", async () => {
    await updateDownloaded()
    updateMigrates()
    fs.writeFileSync(`${databaseFile()}-wal`, 'migrated by 1.1.0')
    const refuse = busyOnce(`${databaseFile()}-wal`)
    const remove = fs.rmSync
    vi.spyOn(fs, 'rmSync').mockImplementation((file, options) => {
      refuse(file)
      remove(file, options)
    })

    choose()

    expect(fs.readFileSync(databaseFile(), 'utf8')).toBe(
      'before 1.1.0 migrated'
    )
    expect(fs.existsSync(`${databaseFile()}-wal`)).toBe(false)
  })

  it('keeps a version that opened, and its database, while launches.json stays locked', async () => {
    await updateDownloaded()
    updateMigrates()
    hold(launchesFile())

    recordGood(bundles, '1.1.0')

    expect(choose()?.info.version).toBe('1.1.0')
    expect(fs.readFileSync(databaseFile(), 'utf8')).toBe('migrated by 1.1.0')
  })

  it('still rolls back an update that never opened, and its database, while launches.json stays locked', async () => {
    await updateDownloaded()
    hold(launchesFile())
    updateMigrates()

    expect(choose()?.info.version).toBe('1.0.0')
    expect(fs.readFileSync(databaseFile(), 'utf8')).toBe(
      'before 1.1.0 migrated'
    )
  })

  it('puts the database back once it is let go', async () => {
    await updateDownloaded()
    updateMigrates()
    hold(databaseFile())
    letGoAfterOneTry()

    expect(choose()?.info.version).toBe('1.0.0')
    expect(fs.readFileSync(databaseFile(), 'utf8')).toBe(
      'before 1.1.0 migrated'
    )
  })

  it('puts the database back on a later launch when it stays locked on this one', async () => {
    await updateDownloaded()
    updateMigrates()
    hold(databaseFile())

    expect(choose()?.info.version).toBe('1.0.0')

    letGo()

    expect(choose()?.info.version).toBe('1.0.0')
    expect(fs.readFileSync(databaseFile(), 'utf8')).toBe(
      'before 1.1.0 migrated'
    )
  })

  it('still puts the database back after trying another version while it stayed locked', async () => {
    await updateDownloaded()
    await downloaded(infoOf('1.0.5'))
    updateMigrates()
    hold(databaseFile())

    expect(choose()?.info.version).toBe('1.0.5')

    recordTrying(bundles, '1.0.5')
    letGo()
    choose()

    expect(fs.readFileSync(databaseFile(), 'utf8')).toBe(
      'before 1.1.0 migrated'
    )
  })

  it('keeps that backup when the next version migrates before it is let go', async () => {
    await updateDownloaded()
    updateMigrates()
    await downloaded(infoOf('1.2.0'))
    hold(databaseFile())

    expect(choose()?.info.version).toBe('1.2.0')

    const backup = path.join(userData, 'data', 'backups', 'unimatrix-2.sqlite')
    fs.writeFileSync(backup, 'migrated by 1.1.0')
    recordTrying(bundles, '1.2.0')
    recordMigrating(bundles, '1.2.0', {file: databaseFile(), backup})
    letGo()

    expect(choose()?.info.version).toBe('1.0.0')
    expect(fs.readFileSync(databaseFile(), 'utf8')).toBe(
      'before 1.1.0 migrated'
    )
  })

  it('leaves the database alone once a version opened it as it was', async () => {
    await updateDownloaded()
    updateMigrates()
    hold(databaseFile())
    choose()
    recordGood(bundles, '1.0.0')
    letGo()
    choose()

    expect(fs.readFileSync(databaseFile(), 'utf8')).toBe('migrated by 1.1.0')
  })

  it('keeps the good version when a later write is cut short', async () => {
    await updateDownloaded()
    hold(launchesFile())
    recordGood(bundles, '1.1.0')
    const write = fs.writeFileSync
    vi.spyOn(fs, 'writeFileSync').mockImplementation(file => {
      write(file, '{"good": "1.')
      throw new Error('disk full')
    })

    expect(() => {
      recordTrying(bundles, '1.2.0')
    }).toThrow('disk full')
    expect(readLaunches(bundles)?.good).toBe('1.1.0')
  })

  it('reads launches.json when an older shell left the incoming file cut short', async () => {
    await updateDownloaded()
    recordGood(bundles, '1.1.0')
    fs.writeFileSync(`${launchesFile()}.incoming`, '{"good": "1.')

    expect(readLaunches(bundles)?.good).toBe('1.1.0')
  })
})

describe('the manifest it hands main', () => {
  it('takes the saved or built-in manifest with the higher sequence, and never goes back', async () => {
    await shipBuiltIn(infoOf('1.0.0'))
    fs.writeFileSync(path.join(builtIn, 'manifest.json'), manifest(3))
    fs.mkdirSync(userData, {recursive: true})
    fs.writeFileSync(path.join(userData, 'manifest.json'), manifest(5))

    expect(choose()?.manifest).toMatchObject({sequence: 5})

    fs.writeFileSync(path.join(userData, 'manifest.json'), manifest(4))

    expect(choose()?.manifest).toBeNull()
  })

  it('drops a manifest signed with another key', async () => {
    await shipBuiltIn(infoOf('1.0.0'))
    fs.writeFileSync(
      path.join(builtIn, 'manifest.json'),
      manifest(3, otherKey())
    )

    expect(choose()?.manifest).toBeNull()
  })

  it('drops a manifest edited after it was signed', async () => {
    await shipBuiltIn(infoOf('1.0.0'))

    const edited = manifest(3).replace('"sequence": 3', '"sequence": 9')

    fs.writeFileSync(path.join(builtIn, 'manifest.json'), edited)

    expect(choose()?.manifest).toBeNull()
  })

  it('still takes a signed manifest laid out with reordered keys and no whitespace', async () => {
    await shipBuiltIn(infoOf('1.0.0'))

    const signed = signManifest(
      {sequence: 3, nested: {a: 1, b: {c: 2, d: 3}}},
      TEST_KEY
    )

    const {signature} = JSON.parse(signed) as {signature: string}

    const reordered = JSON.stringify({
      signature,
      nested: {b: {d: 3, c: 2}, a: 1},
      sequence: 3,
    })

    fs.writeFileSync(path.join(builtIn, 'manifest.json'), reordered)

    expect(choose()?.manifest).toMatchObject({sequence: 3})
  })
})
