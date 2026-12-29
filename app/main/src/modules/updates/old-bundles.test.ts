import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import wholeFiles from 'original-fs'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'

import {removeOldBundles} from './main'

let folder: string
let userData: string
let resources: string
let bundles: string

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-old-bundles-'))
  userData = path.join(folder, 'user-data')
  resources = path.join(folder, 'resources')
  bundles = path.join(userData, 'bundles')
  fs.mkdirSync(bundles, {recursive: true})
  shipBuiltIn('1.0.0')
  vi.spyOn(process.stderr, 'write').mockReturnValue(true)
})

afterEach(() => {
  vi.restoreAllMocks()
  wholeFiles.rmSync(folder, {recursive: true, force: true})
})

function shipBuiltIn(version: string) {
  fs.mkdirSync(path.join(resources, 'bundle'), {recursive: true})
  fs.writeFileSync(
    path.join(resources, 'bundle', 'bundle.json'),
    JSON.stringify({version, commit: 'a'.repeat(40), minShell: 1})
  )
}

function install(...versions: string[]) {
  for (const version of versions) {
    wholeFiles.writeFileSync(path.join(bundles, `${version}.asar`), version)
    fs.writeFileSync(path.join(bundles, `${version}.asar.sig`), version)
  }
}

function filesOf(...versions: string[]) {
  return versions.flatMap(version => [`${version}.asar`, `${version}.asar.sig`])
}

function left() {
  return fs.readdirSync(bundles).toSorted()
}

function removeOld(version: string) {
  removeOldBundles({userData, resources, version})
}

function hold(name: string) {
  const remove = wholeFiles.rmSync

  return vi.spyOn(wholeFiles, 'rmSync').mockImplementation((file, options) => {
    if (file === path.join(bundles, name)) {
      throw Object.assign(new Error('EBUSY'), {code: 'EBUSY'})
    }

    remove(file, options)
  })
}

it('deletes bundles older than the running one with their signatures, and keeps the running, newer and built-in ones', () => {
  install('1.0.0', '1.2.0', '1.9.0', '1.10.0', '1.11.0')
  fs.writeFileSync(path.join(bundles, 'launches.json'), '{}')

  removeOld('1.10.0')

  expect(left()).toEqual([
    ...filesOf('1.0.0', '1.10.0', '1.11.0'),
    'launches.json',
  ])
})

it.each(['1.1.0.asar', '1.1.0.asar.sig'])(
  'deletes the rest while %s is locked, and that one on the next launch',
  name => {
    install('1.0.0', '1.1.0', '1.2.0', '1.3.0')
    const held = hold(name)

    removeOld('1.3.0')

    expect(left()).toContain(name)
    expect(left()).not.toContain('1.2.0.asar')

    held.mockRestore()
    removeOld('1.3.0')

    expect(left()).toEqual(filesOf('1.0.0', '1.3.0'))
  }
)

it('deletes nothing while it can’t tell which bundle is the built-in copy', () => {
  install('1.0.0', '1.1.0')
  fs.rmSync(path.join(resources, 'bundle', 'bundle.json'))

  removeOld('1.1.0')

  expect(left()).toEqual(filesOf('1.0.0', '1.1.0'))
})
