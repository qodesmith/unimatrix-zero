import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, expect, it} from 'vitest'

import {sandboxSettings} from './sandbox-settings'

const made: string[] = []

afterEach(() => {
  for (const folder of made.splice(0)) {
    fs.rmSync(folder, {recursive: true, force: true})
  }
})

function madeFolder() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-tree-'))
  made.push(folder)

  return folder
}

function trees() {
  const treesFolder = madeFolder()
  const workingCopiesFolder = madeFolder()
  const attached = madeFolder()
  const tree = path.join(treesFolder, 'one')
  const ownAttached = path.join(attached, 'one')
  fs.mkdirSync(tree)
  fs.mkdirSync(ownAttached)

  return {
    treeId: 'one',
    workingCopy: tree,
    treesFolder,
    workingCopiesFolder,
    hiddenFolders: [],
    attachmentFolders: {own: ownAttached, all: attached},
    configDir: madeFolder(),
  }
}

function withConfig() {
  const providers = path.join(madeFolder(), 'providers')
  const configDir = path.join(providers, 'claude')
  const stores = madeFolder()
  fs.mkdirSync(configDir, {recursive: true})

  return {
    folders: {...trees(), hiddenFolders: [providers, stores], configDir},
    providers,
    stores,
  }
}

it('under Supervised, hides the hidden folder that holds claude’s config folder from commands, and leaves it out of the Read deny rules that hold the other hidden folders', () => {
  const {folders, providers, stores} = withConfig()

  const {sandbox, permissions} = sandboxSettings(
    {
      permissionMode: 'supervised',
      ...folders,
      vendorProgram: {program: null, configDir: folders.configDir},
    },
    {available: true},
    'darwin'
  )

  expect(sandbox?.filesystem?.denyRead).toEqual(
    expect.arrayContaining([providers, stores])
  )
  expect(permissions?.deny).toContain(`Read(/${stores}/**)`)
  expect(permissions?.deny.filter(rule => rule.includes(providers))).toEqual([])
})

const LEAVING = 'Bash(dangerouslyDisableSandbox:true)'

it.each([
  ['auto', true, []],
  ['auto-accept-edits', true, [LEAVING]],
  ['supervised', false, [LEAVING]],
] as const)(
  'under %s, turns the Sandbox on, approving commands inside it itself: %s, with the ask rules %j',
  (mode, autoAllowed, ask) => {
    const folders = trees()

    const {sandbox, permissions} = sandboxSettings(
      {
        permissionMode: mode,
        ...folders,
        vendorProgram: {program: null, configDir: folders.configDir},
      },
      {available: true},
      'darwin'
    )

    expect(sandbox).toMatchObject({
      enabled: true,
      autoAllowBashIfSandboxed: autoAllowed,
      allowUnsandboxedCommands: true,
    })
    expect(permissions?.ask).toEqual(ask)
  }
)

it('from a later Working copy, lets commands write only there and read this Tree’s other Branches, and hides every Tree’s Working copies but this Tree’s', () => {
  const folders = trees()
  const branch = path.join(folders.workingCopiesFolder, 'one', 'b1')
  fs.mkdirSync(branch, {recursive: true})

  const {sandbox} = sandboxSettings(
    {
      permissionMode: 'auto-accept-edits',
      ...folders,
      workingCopy: branch,
      vendorProgram: {program: null, configDir: folders.configDir},
    },
    {available: true},
    'darwin'
  )

  expect(sandbox?.filesystem?.allowWrite?.[0]).toBe(branch)
  expect(sandbox?.filesystem?.allowWrite).not.toContain(
    path.join(folders.treesFolder, 'one')
  )
  expect(sandbox?.filesystem?.allowRead).toEqual([
    path.join(folders.treesFolder, 'one'),
    path.join(folders.workingCopiesFolder, 'one'),
    folders.attachmentFolders.own,
  ])
  expect(sandbox?.filesystem?.denyRead).toEqual(
    expect.arrayContaining([folders.treesFolder, folders.workingCopiesFolder])
  )
})

it('under Full access, sets no Sandbox and no permission rules', () => {
  const folders = trees()

  expect(
    sandboxSettings(
      {
        permissionMode: 'full-access',
        ...folders,
        vendorProgram: {program: null, configDir: folders.configDir},
      },
      {available: true},
      'darwin'
    )
  ).toEqual({})
})

it('on Linux, lets commands write the package caches where Linux keeps them, and hides the keyrings from commands and Read', () => {
  const folders = trees()
  const home = os.homedir()

  const {sandbox, permissions} = sandboxSettings(
    {
      permissionMode: 'supervised',
      ...folders,
      vendorProgram: {program: null, configDir: folders.configDir},
    },
    {available: true},
    'linux'
  )

  expect(sandbox?.filesystem?.allowWrite).toEqual(
    expect.arrayContaining([
      path.join(home, '.cache'),
      path.join(home, '.local', 'share', 'pnpm', 'store'),
    ])
  )
  expect(sandbox?.filesystem?.allowWrite).not.toContain(
    path.join(home, 'Library', 'Caches')
  )
  expect(sandbox?.filesystem?.denyRead).toContain(
    path.join(home, '.local', 'share', 'keyrings')
  )
  expect(permissions?.deny).toContain(
    `Read(/${path.join(home, '.local', 'share', 'keyrings')}/**)`
  )
})

it('on Windows, names a folder in a Read deny rule as `claude` matches it, with its drive letter lowercased and / between its parts', () => {
  const folders = {...trees(), hiddenFolders: [String.raw`C:\Users\alice\.uz`]}

  const {permissions} = sandboxSettings(
    {
      permissionMode: 'supervised',
      ...folders,
      vendorProgram: {program: null, configDir: folders.configDir},
    },
    {available: false, reason: 'not-on-this-platform'},
    'win32'
  )

  expect(permissions?.deny).toContain('Read(//c/Users/alice/.uz/**)')
})
