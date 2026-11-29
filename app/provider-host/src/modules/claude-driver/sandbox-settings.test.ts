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
  const attached = madeFolder()
  const tree = path.join(treesFolder, 'one')
  const ownAttached = path.join(attached, 'one')
  fs.mkdirSync(tree)
  fs.mkdirSync(ownAttached)

  return {
    treeFolder: tree,
    treesFolder,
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
  ['auto', false, []],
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

it('under Full access, sets no Sandbox and no permission rules', () => {
  const folders = trees()

  expect(
    sandboxSettings(
      {
        permissionMode: 'full-access',
        ...folders,
        vendorProgram: {program: null, configDir: folders.configDir},
      },
      'darwin'
    )
  ).toEqual({})
})
