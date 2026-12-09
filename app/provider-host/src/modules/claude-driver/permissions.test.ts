import type {ApprovalEvent} from '#modules/approvals/main'

import {createApprovals} from '#modules/approvals/main'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, expect, it, vi} from 'vitest'

import {
  actionOf,
  askOn,
  editDecision,
  permissionOptions,
  readDecision,
} from './permissions'
import {projectKeyOf} from './transcripts'

const made: string[] = []

afterEach(() => {
  vi.restoreAllMocks()

  for (const folder of made.splice(0)) {
    fs.rmSync(folder, {recursive: true, force: true})
  }
})

const NO_MCP_TOOLS = null

function tempFolder() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-tree-'))
  made.push(folder)

  return folder
}

function trees() {
  const treesFolder = tempFolder()
  const tree = path.join(treesFolder, 'one')
  const other = path.join(treesFolder, 'two')
  const workingCopiesFolder = tempFolder()
  const branch = path.join(workingCopiesFolder, 'one', 'b1')
  const otherBranch = path.join(workingCopiesFolder, 'two', 'b2')
  const attached = tempFolder()
  const ownAttached = path.join(attached, 'one')
  const otherAttached = path.join(attached, 'two')
  fs.mkdirSync(tree)
  fs.mkdirSync(other)
  fs.mkdirSync(ownAttached)
  fs.mkdirSync(otherAttached)
  fs.mkdirSync(branch, {recursive: true})
  fs.mkdirSync(otherBranch, {recursive: true})

  return {
    folders: {
      treeId: 'one',
      workingCopy: tree,
      treesFolder,
      workingCopiesFolder,
      hiddenFolders: [],
      attachmentFolders: {own: ownAttached, all: attached},
      configDir: tempFolder(),
    },
    treesFolder,
    tree,
    other,
    workingCopiesFolder,
    branch,
    otherBranch,
    attached,
    ownAttached,
    otherAttached,
  }
}

const CANT_BE_READ = 'This path is in a folder that can’t be read from here.'

it('asks about an edit in the Tree’s files by its full path, a relative one too, and one through the real path of the folder', () => {
  const tree = tempFolder()
  const real = fs.realpathSync(tree)

  expect(actionOf('Write', {file_path: 'notes.txt'}, tree)).toEqual({
    kind: 'edit',
    paths: [path.join(tree, 'notes.txt')],
    inTreeFiles: true,
  })
  expect(
    actionOf('Edit', {file_path: path.join(real, 'deep', 'a.md')}, tree)
  ).toMatchObject({inTreeFiles: true})
  expect(
    actionOf('NotebookEdit', {notebook_path: path.join(tree, 'a.ipynb')}, tree)
  ).toMatchObject({kind: 'edit', inTreeFiles: true})
})

it('asks about an edit outside the Tree’s files as one other Branches will see', () => {
  const tree = tempFolder()
  const zshrc = path.join(os.homedir(), '.zshrc')

  expect(actionOf('Write', {file_path: zshrc}, tree)).toEqual({
    kind: 'edit',
    paths: [zshrc],
    inTreeFiles: false,
  })
  expect(
    actionOf('Edit', {file_path: path.join(tree, '..', 'x.txt')}, tree)
  ).toMatchObject({inTreeFiles: false})
})

it('asks about an edit by a `~` path, or one with a space before it, as the file `claude` would write', () => {
  const tree = tempFolder()
  const home = tempFolder()
  vi.spyOn(os, 'homedir').mockReturnValue(home)

  expect(actionOf('Write', {file_path: '~/.zshrc'}, tree)).toEqual({
    kind: 'edit',
    paths: [path.join(home, '.zshrc')],
    inTreeFiles: false,
  })
  expect(
    actionOf('NotebookEdit', {notebook_path: ` ${home}/a.ipynb`}, tree)
  ).toEqual({
    kind: 'edit',
    paths: [path.join(home, 'a.ipynb')],
    inTreeFiles: false,
  })
})

it('asks about a command, a host, an MCP tool and any other tool by what each names', () => {
  const tree = tempFolder()

  expect(actionOf('Bash', {command: 'touch made.txt'}, tree)).toEqual({
    kind: 'command',
    command: 'touch made.txt',
  })
  expect(actionOf('PowerShell', {command: 'ni made.txt'}, tree)).toEqual({
    kind: 'command',
    command: 'ni made.txt',
  })
  expect(
    actionOf('WebFetch', {url: 'https://docs.example.com:8443/a?b'}, tree)
  ).toEqual({kind: 'host', host: 'docs.example.com'})
  expect(actionOf('mcp__linear_app__create_issue', {}, tree)).toEqual({
    kind: 'mcp-tool',
    server: 'linear_app',
    tool: 'create_issue',
  })
  expect(actionOf('WebSearch', {}, tree)).toEqual({
    kind: 'tool',
    name: 'WebSearch',
  })
})

it('asks about the retry of a command outside the Sandbox as that form alone, and about the Sandbox’s network prompt by its host', () => {
  const tree = tempFolder()

  expect(
    actionOf(
      'Bash',
      {command: 'touch ../made.txt', dangerouslyDisableSandbox: true},
      tree
    )
  ).toEqual({
    kind: 'command',
    command: 'touch ../made.txt',
    outsideSandbox: true,
  })
  expect(
    actionOf(
      'Bash',
      {command: 'touch made.txt', dangerouslyDisableSandbox: false},
      tree
    )
  ).toEqual({kind: 'command', command: 'touch made.txt'})
  expect(actionOf('SandboxNetworkAccess', {host: 'example.com'}, tree)).toEqual(
    {kind: 'host', host: 'example.com', fromCommand: true}
  )
})

it('denies the Sandbox’s network prompt that names no host, with no card and no grant, and still asks about one that names a host', async () => {
  const tree = tempFolder()
  const approvals = createApprovals()
  const events: ApprovalEvent[] = []

  const canUseTool = askOn(
    {
      current: approvals.forReply(
        {treeId: 'tree-1', replyId: 'reply-1', grants: [], workingCopy: tree},
        event => {
          events.push(event)
        }
      ),
    },
    tree
  )

  async function prompted(input: {host?: string | number}) {
    const asked = canUseTool('SandboxNetworkAccess', input, {
      signal: new AbortController().signal,
      toolUseID: 'prompt-1',
      requestId: 'request-1',
    })

    for (const event of events) {
      if (event.type === 'APPROVAL_REQUESTED') {
        approvals.answer(event.approvalId, 'always-allow')
      }
    }

    return await asked
  }

  const denied = [
    await prompted({}),
    await prompted({host: ''}),
    await prompted({host: 7}),
  ]

  expect(denied).toEqual(
    Array.from({length: 3}, () => ({
      behavior: 'deny',
      message: expect.stringContaining('no host'),
    }))
  )
  expect(events).toEqual([])

  await expect(prompted({host: 'example.com'})).resolves.toMatchObject({
    behavior: 'allow',
  })
  expect(events).toMatchObject([
    {type: 'APPROVAL_REQUESTED', action: {kind: 'host', host: 'example.com'}},
    {type: 'APPROVAL_RESOLVED', answer: 'always-allow'},
  ])
})

it('refuses a Read, a Glob and a Grep of another Tree’s files, by a relative path and a Glob pattern too, and lets through one of this Tree’s files or outside every Tree', () => {
  const {folders, tree, other} = trees()
  const beside = tempFolder()

  function decided(toolName: string, input: Record<string, string>) {
    return readDecision(toolName, input, folders).permissionDecision
  }

  expect([
    decided('Read', {file_path: path.join(other, 'secret.txt')}),
    decided('Read', {file_path: path.join('..', 'two', 'secret.txt')}),
    decided('Read', {file_path: path.join(fs.realpathSync(other), 'a.txt')}),
    decided('Glob', {pattern: '*.txt', path: other}),
    decided('Glob', {pattern: path.join(other, '**')}),
    decided('Glob', {pattern: path.join('*', '..', '..', 'two', '**')}),
    decided('Grep', {pattern: 'PLOVER', path: other}),
  ]).toEqual(Array.from({length: 7}, () => 'deny'))

  expect([
    decided('Read', {file_path: path.join(tree, 'notes.txt')}),
    decided('Read', {file_path: 'notes.txt'}),
    decided('Read', {file_path: path.join(os.homedir(), '.zshrc')}),
    decided('Glob', {pattern: '**/*.txt'}),
    decided('Glob', {pattern: '*.txt', path: tree}),
    decided('Glob', {pattern: path.join(tree, 'src', '{a,b}', '*.ts')}),
    decided('Glob', {pattern: '*.txt', path: beside}),
    decided('Grep', {pattern: '../two'}),
    decided('Grep', {pattern: 'PLOVER', path: beside}),
  ]).toEqual(Array.from({length: 9}, () => 'allow'))
})

it.runIf(fs.existsSync(os.tmpdir().toUpperCase()))(
  'refuses a Read, a Glob and a Grep of another Tree’s files through a folder’s name in another letter case, on a disk that ignores case',
  () => {
    const {folders, treesFolder} = trees()

    const other = path.join(
      path.dirname(treesFolder),
      path.basename(treesFolder).toUpperCase(),
      'two'
    )

    function decided(toolName: string, input: Record<string, string>) {
      return readDecision(toolName, input, folders).permissionDecision
    }

    expect([
      decided('Read', {file_path: path.join(other, 'secret.txt')}),
      decided('Glob', {pattern: '*.txt', path: other}),
      decided('Grep', {pattern: 'PLOVER', path: other}),
    ]).toEqual(['deny', 'deny', 'deny'])
  }
)

it('refuses a Read, a Glob and a Grep that reach another Tree through a `~` path or a path with a space before it', () => {
  const {folders, treesFolder, other} = trees()
  vi.spyOn(os, 'homedir').mockReturnValue(path.dirname(treesFolder))
  const fromHome = `~/${path.basename(treesFolder)}/two`

  function decided(toolName: string, input: Record<string, string>) {
    return readDecision(toolName, input, folders).permissionDecision
  }

  expect([
    decided('Read', {file_path: `${fromHome}/secret.txt`}),
    decided('Glob', {pattern: '*.txt', path: fromHome}),
    decided('Grep', {pattern: 'PLOVER', path: fromHome}),
    decided('Grep', {pattern: 'PLOVER', path: '~'}),
    decided('Read', {file_path: ` ${path.join(other, 'secret.txt')}`}),
    decided('Grep', {pattern: 'PLOVER', path: ` ${treesFolder}`}),
  ]).toEqual(Array.from({length: 6}, () => 'deny'))
})

it('refuses a Glob and a Grep that start at or above the folder of every Tree, by a pattern with a wildcard above it too, and tells the Model to search a narrower folder', () => {
  const {folders, treesFolder} = trees()
  const above = path.dirname(treesFolder)
  const {root} = path.parse(treesFolder)

  expect([
    readDecision('Grep', {pattern: 'PLOVER', path: treesFolder}, folders),
    readDecision('Grep', {pattern: 'PLOVER', path: above}, folders),
    readDecision('Grep', {pattern: 'PLOVER', path: root}, folders),
    readDecision('Glob', {pattern: '**/secret.txt', path: above}, folders),
    readDecision('Glob', {pattern: '**', path: root}, folders),
    readDecision('Glob', {pattern: path.join('..', '**')}, folders),
    readDecision('Glob', {pattern: path.join('..', '..', '*')}, folders),
    readDecision(
      'Glob',
      {pattern: path.join(above, 'uz-tr*', '**', 'secret.txt')},
      folders
    ),
    readDecision(
      'Glob',
      {pattern: path.join(above, `{${path.basename(treesFolder)},x}`, '**')},
      folders
    ),
  ]).toEqual(
    Array.from({length: 9}, () => ({
      permissionDecision: 'deny',
      permissionDecisionReason: expect.stringContaining('narrower folder'),
    }))
  )
})

it('refuses a Read, a Glob and a Grep of another Tree’s attachments, by a relative path, a Glob pattern and a symlink too, and lets through this Tree’s own', () => {
  const {folders, tree, ownAttached, otherAttached} = trees()
  const fromTree = path.relative(tree, otherAttached)
  fs.symlinkSync(otherAttached, path.join(tree, 'theirs'))

  function decided(toolName: string, input: Record<string, string>) {
    return readDecision(toolName, input, folders)
  }

  expect([
    decided('Read', {file_path: path.join(otherAttached, 'sha', 'memo.txt')}),
    decided('Read', {file_path: path.join(fromTree, 'sha', 'memo.txt')}),
    decided('Read', {file_path: path.join('theirs', 'sha', 'memo.txt')}),
    decided('Glob', {pattern: '**', path: otherAttached}),
    decided('Glob', {pattern: path.join(otherAttached, '**')}),
    decided('Grep', {pattern: 'PLOVER', path: otherAttached}),
  ]).toEqual(
    Array.from({length: 6}, () => ({
      permissionDecision: 'deny',
      permissionDecisionReason: CANT_BE_READ,
    }))
  )

  expect(
    [
      decided('Read', {file_path: path.join(ownAttached, 'sha', 'memo.txt')}),
      decided('Glob', {pattern: '**', path: ownAttached}),
      decided('Glob', {pattern: path.join(ownAttached, '**', '*.txt')}),
      decided('Grep', {pattern: 'PLOVER', path: ownAttached}),
    ].map(decision => decision.permissionDecision)
  ).toEqual(Array.from({length: 4}, () => 'allow'))
})

it('refuses a Glob and a Grep that start at or above the folder of every Tree’s attachments, and tells the Model to search a narrower folder', () => {
  const {folders, attached} = trees()

  expect([
    readDecision('Grep', {pattern: 'PLOVER', path: attached}, folders),
    readDecision('Glob', {pattern: '**', path: attached}, folders),
    readDecision('Glob', {pattern: path.join(attached, '*', '**')}, folders),
    readDecision(
      'Grep',
      {pattern: 'PLOVER', path: path.dirname(attached)},
      folders
    ),
  ]).toEqual(
    Array.from({length: 4}, () => ({
      permissionDecision: 'deny',
      permissionDecisionReason: expect.stringContaining('narrower folder'),
    }))
  )
})

function withConfig() {
  const {folders, tree, other} = trees()
  const providers = path.join(tempFolder(), 'providers')
  const configDir = path.join(providers, 'claude')
  const projects = path.join(configDir, 'projects')
  const saved = path.join(projects, projectKeyOf(tree), 'session-1')
  const stores = tempFolder()
  fs.mkdirSync(path.join(saved, 'tool-results'), {recursive: true})
  fs.mkdirSync(path.join(projects, projectKeyOf(other), 'session-2'), {
    recursive: true,
  })

  return {
    folders: {...folders, hiddenFolders: [providers, stores], configDir},
    tree,
    other,
    providers,
    configDir,
    projects,
    saved,
    stores,
  }
}

it('lets through a Read of a tool’s output that claude saved in another of this Tree’s Working copies, which a forked session names, and refuses one saved for another Tree’s', () => {
  const {folders, projects, tree} = withConfig()
  const branch = path.join(folders.workingCopiesFolder, 'one', 'b1')
  const own = path.join(projects, projectKeyOf(tree), 's', 'tool-results')

  const fromBranch = path.join(
    projects,
    projectKeyOf(branch),
    's',
    'tool-results'
  )

  const otherTrees = path.join(
    projects,
    projectKeyOf(path.join(folders.workingCopiesFolder, 'two', 'b2')),
    's',
    'tool-results'
  )

  for (const folder of [own, fromBranch, otherTrees]) {
    fs.mkdirSync(folder, {recursive: true})
  }

  function decided(file: string, given: typeof folders) {
    return readDecision('Read', {file_path: file}, given).permissionDecision
  }

  expect([
    decided(path.join(own, 'a.txt'), {...folders, workingCopy: branch}),
    decided(path.join(fromBranch, 'a.txt'), folders),
    decided(path.join(otherTrees, 'a.txt'), folders),
  ]).toEqual(['allow', 'allow', 'deny'])
})

it('lets through a Read of a tool’s output that claude saved for this Tree, by a real, a `~` or a space-led path too, and a Glob or a Grep inside its folder', () => {
  const {folders, saved} = withConfig()
  const output = path.join(saved, 'tool-results', 'b1.txt')
  fs.writeFileSync(output, 'HERON\n')
  vi.spyOn(os, 'homedir').mockReturnValue(path.dirname(folders.configDir))

  function decided(toolName: string, input: Record<string, string>) {
    return readDecision(toolName, input, folders).permissionDecision
  }

  const fromHome = `~/claude/${path.relative(folders.configDir, output)}`

  expect([
    decided('Read', {file_path: output}),
    decided('Read', {file_path: fs.realpathSync(output)}),
    decided('Read', {file_path: fromHome}),
    decided('Read', {file_path: ` ${output}`}),
    decided('Grep', {pattern: 'HERON', path: path.dirname(output)}),
    decided('Glob', {pattern: path.join(saved, 'tool-results', '*.txt')}),
  ]).toEqual(Array.from({length: 6}, () => 'allow'))
})

it.runIf(fs.existsSync(os.tmpdir().toUpperCase()))(
  'lets through a Read of a tool’s output that claude saved for this Tree when the Tree’s folder comes in another letter case, on a disk that ignores case',
  () => {
    const {folders, saved} = withConfig()
    const output = path.join(saved, 'tool-results', 'b1.txt')
    fs.writeFileSync(output, 'HERON\n')

    expect(
      readDecision(
        'Read',
        {file_path: output},
        {...folders, workingCopy: folders.workingCopy.toUpperCase()}
      ).permissionDecision
    ).toBe('allow')
  }
)

it('refuses a Read of claude’s config folder but this Tree’s saved outputs, another Tree’s sessions included, and of the other hidden folders, and tells the Model the folder can’t be read', () => {
  const {folders, other, providers, configDir, projects, saved, stores} =
    withConfig()

  const otherSaved = path.join(projects, projectKeyOf(other), 'session-2')
  vi.spyOn(os, 'homedir').mockReturnValue(path.dirname(configDir))

  function decided(toolName: string, input: Record<string, string>) {
    return readDecision(toolName, input, folders)
  }

  expect([
    decided('Read', {
      file_path: path.join(otherSaved, 'tool-results', 'b2.txt'),
    }),
    decided('Read', {file_path: path.join(saved, 'transcript.jsonl')}),
    decided('Read', {file_path: path.join(saved, '..', 'session-1.jsonl')}),
    decided('Read', {
      file_path: path.join(saved, 'tool-results', '..', '..', 'x.jsonl'),
    }),
    decided('Read', {file_path: path.join(configDir, '.claude.json')}),
    decided('Read', {file_path: '~/claude/.credentials.json'}),
    decided('Read', {file_path: ` ${path.join(configDir, '.claude.json')}`}),
    decided('Read', {file_path: path.join(providers, 'chatgpt', 'auth.json')}),
    decided('Read', {file_path: path.join(stores, 'one', 'HEAD')}),
    decided('Grep', {pattern: 'PLOVER', path: configDir}),
    decided('Grep', {pattern: 'PLOVER', path: projects}),
    decided('Grep', {pattern: 'PLOVER', path: path.dirname(saved)}),
    decided('Grep', {pattern: 'PLOVER', path: saved}),
    decided('Glob', {pattern: '**', path: projects}),
    decided('Glob', {pattern: path.join(configDir, '**', 'tool-results', '*')}),
    decided('Glob', {
      pattern: path.join(path.dirname(saved), '*', 'tool-results', '*'),
    }),
    decided('Glob', {
      pattern: path.join('..', '..', '..', '..', 'two', '**'),
      path: path.join(saved, 'tool-results'),
    }),
    decided('Grep', {pattern: 'PLOVER', path: stores}),
  ]).toEqual(
    Array.from({length: 18}, () => ({
      permissionDecision: 'deny',
      permissionDecisionReason: CANT_BE_READ,
    }))
  )
})

it('refuses a Glob and a Grep that start above a hidden folder, by a pattern with a wildcard above it too, and tells the Model to search a narrower folder', () => {
  const {folders, providers} = withConfig()
  const above = path.dirname(providers)

  expect([
    readDecision('Grep', {pattern: 'PLOVER', path: above}, folders),
    readDecision(
      'Glob',
      {pattern: path.join(above, 'prov*', 'claude', '**')},
      folders
    ),
  ]).toEqual(
    Array.from({length: 2}, () => ({
      permissionDecision: 'deny',
      permissionDecisionReason: expect.stringContaining('narrower folder'),
    }))
  )
})

const CHANGED_ELSEWHERE =
  'This path is in a folder that can’t be changed from here.'

function hidden() {
  const {folders, ...paths} = trees()
  const appFolder = tempFolder()

  return {
    folders: {...folders, hiddenFolders: [appFolder]},
    ...paths,
    appFolder,
  }
}

it('refuses a Write, an Edit and a NotebookEdit into another Tree’s files or one of the app’s hidden folders, by a relative, a real, a `~` or a space-led path too, and tells the Model the folder can’t be changed', () => {
  const {folders, treesFolder, other, appFolder} = hidden()
  vi.spyOn(os, 'homedir').mockReturnValue(path.dirname(appFolder))
  const fromHome = `~/${path.basename(appFolder)}`

  function decided(toolName: string, input: Record<string, string>) {
    return editDecision(toolName, input, folders)
  }

  expect([
    decided('Write', {file_path: path.join(other, 'a.txt')}),
    decided('Edit', {file_path: path.join('..', 'two', 'a.txt')}),
    decided('NotebookEdit', {notebook_path: path.join(other, 'a.ipynb')}),
    decided('Write', {file_path: path.join(treesFolder, 'three', 'a.txt')}),
    decided('Edit', {file_path: ` ${path.join(other, 'a.txt')}`}),
    decided('Write', {file_path: path.join(appFolder, 'unimatrix.sqlite')}),
    decided('Edit', {
      file_path: path.join(fs.realpathSync(appFolder), 'deep', 'a.json'),
    }),
    decided('NotebookEdit', {notebook_path: `${fromHome}/a.ipynb`}),
    decided('Write', {file_path: ` ${fromHome}/a.txt`}),
  ]).toEqual(
    Array.from({length: 9}, () => ({
      permissionDecision: 'deny',
      permissionDecisionReason: CHANGED_ELSEWHERE,
    }))
  )
})

it('refuses a Write, an Edit and a NotebookEdit into an attachment, this Tree’s own too, and tells the Model the folder can’t be changed', () => {
  const {folders, tree, ownAttached, otherAttached} = hidden()

  function decided(toolName: string, input: Record<string, string>) {
    return editDecision(toolName, input, folders)
  }

  expect([
    decided('Write', {file_path: path.join(ownAttached, 'sha', 'memo.txt')}),
    decided('Edit', {
      file_path: path.join(path.relative(tree, ownAttached), 'memo.txt'),
    }),
    decided('Edit', {file_path: path.join(otherAttached, 'sha', 'memo.txt')}),
    decided('NotebookEdit', {notebook_path: path.join(ownAttached, 'a.ipynb')}),
  ]).toEqual(
    Array.from({length: 4}, () => ({
      permissionDecision: 'deny',
      permissionDecisionReason: CHANGED_ELSEWHERE,
    }))
  )
})

it('leaves an edit in this Tree’s files, outside every Tree or in a credential folder to its card', () => {
  const {folders, tree} = hidden()
  const beside = tempFolder()

  function decided(toolName: string, input: Record<string, string>) {
    return editDecision(toolName, input, folders)
  }

  expect([
    decided('Write', {file_path: 'notes.txt'}),
    decided('Edit', {file_path: path.join(tree, 'deep', 'a.md')}),
    decided('NotebookEdit', {notebook_path: path.join(tree, 'a.ipynb')}),
    decided('Write', {file_path: path.join(beside, 'x.txt')}),
    decided('Edit', {file_path: '~/.zshrc'}),
    decided('Write', {file_path: path.join(os.homedir(), '.ssh', 'config')}),
  ]).toEqual(Array.from({length: 6}, () => ({})))
})

function hooksAnswering(hooks: ReturnType<typeof permissionOptions>['hooks']) {
  return async (toolName: string, filePath: string) =>
    Promise.all(
      (hooks?.PreToolUse ?? [])
        .filter(({matcher}) => matcher?.split('|').includes(toolName))
        .flatMap(matched => matched.hooks)
        .map(async hook =>
          hook(
            {
              hook_event_name: 'PreToolUse',
              session_id: 's',
              transcript_path: '/t',
              cwd: '/',
              tool_name: toolName,
              tool_input: {file_path: filePath},
              tool_use_id: 'u',
            },
            'u',
            {signal: new AbortController().signal}
          )
        )
    )
}

function refusal(own: string) {
  return {
    permissionDecision: 'deny',
    permissionDecisionReason: `This path is in another branch’s working folder, which you may read but never change. Write only in your own, ${own}.`,
  }
}

it('refuses a Write, an Edit and a NotebookEdit into another Branch’s Working copy from either kind of folder, naming the AI’s own, and leaves its own to its card', () => {
  const {folders, tree, branch, workingCopiesFolder} = trees()
  const later = {...folders, workingCopy: branch}
  const sibling = path.join(workingCopiesFolder, 'one', 'b9')

  expect([
    editDecision('Write', {file_path: path.join(branch, 'a.txt')}, folders),
    editDecision('Edit', {file_path: path.join(sibling, 'a.txt')}, folders),
  ]).toEqual([refusal(tree), refusal(tree)])
  expect([
    editDecision('Write', {file_path: path.join(tree, 'a.txt')}, later),
    editDecision(
      'NotebookEdit',
      {notebook_path: path.join(sibling, 'a.ipynb')},
      later
    ),
    editDecision('Edit', {file_path: path.join('..', 'b9', 'a.txt')}, later),
  ]).toEqual([refusal(branch), refusal(branch), refusal(branch)])
  expect([
    editDecision('Write', {file_path: 'a.txt'}, later),
    editDecision('Edit', {file_path: path.join(branch, 'deep', 'a.md')}, later),
  ]).toEqual([{}, {}])
})

it('counts the Linked folder as another Branch’s to every Reply not in it, and lets the Reply in it read its Tree’s other Branches but never edit them', () => {
  const {folders, tree, branch, other} = trees()
  const linked = tempFolder()
  const elsewhere = {...folders, workingCopy: branch, linkedFolder: linked}
  const inFolder = {...folders, workingCopy: linked, linkedFolder: linked}

  expect([
    editDecision('Write', {file_path: path.join(linked, 'a.txt')}, elsewhere),
    editDecision('Edit', {file_path: path.join(tree, 'a.txt')}, inFolder),
    editDecision('Edit', {file_path: path.join(branch, 'a.txt')}, inFolder),
  ]).toEqual([refusal(branch), refusal(linked), refusal(linked)])
  expect([
    editDecision('Write', {file_path: path.join(linked, 'a.txt')}, inFolder),
    readDecision('Read', {file_path: path.join(linked, 'a.txt')}, elsewhere)
      .permissionDecision,
    readDecision('Read', {file_path: path.join(tree, 'a.txt')}, inFolder)
      .permissionDecision,
    readDecision('Read', {file_path: path.join(other, 'a.txt')}, inFolder)
      .permissionDecision,
  ]).toEqual([{}, 'allow', 'allow', 'deny'])
})

it('lets through a Read, a Glob and a Grep of another Branch’s Working copy, and refuses one of another Tree’s or one that starts above every Tree’s', () => {
  const {folders, tree, branch, otherBranch, workingCopiesFolder} = trees()
  const later = {...folders, workingCopy: branch}

  function decided(
    toolName: string,
    input: Record<string, string>,
    given = later
  ) {
    return readDecision(toolName, input, given).permissionDecision
  }

  expect([
    decided('Read', {file_path: path.join(tree, 'notes.txt')}),
    decided('Glob', {pattern: '*.txt', path: tree}),
    decided('Grep', {
      pattern: 'PLOVER',
      path: path.join(workingCopiesFolder, 'one'),
    }),
    decided('Read', {file_path: path.join(branch, 'a.txt')}, folders),
  ]).toEqual(['allow', 'allow', 'allow', 'allow'])
  expect([
    decided('Read', {file_path: path.join(otherBranch, 'secret.txt')}),
    decided('Read', {file_path: path.join(otherBranch, 'secret.txt')}, folders),
    decided('Glob', {pattern: '*.txt', path: workingCopiesFolder}),
  ]).toEqual(['deny', 'deny', 'deny'])
})

it('under Supervised, has claude refuse an edit into another Tree before it asks, and ask about one in this Tree', async () => {
  const {folders, other, tree} = hidden()

  const {hooks} = permissionOptions(
    {
      permissionMode: 'supervised',
      ...folders,
      vendorProgram: {program: null, configDir: folders.configDir},
    },
    {current: null},
    NO_MCP_TOOLS
  )

  const hookAnswer = hooksAnswering(hooks)

  expect(await hookAnswer('Write', path.join(other, 'a.txt'))).toEqual([
    {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: CHANGED_ELSEWHERE,
      },
    },
  ])
  expect(await hookAnswer('Write', path.join(tree, 'a.txt'))).toEqual([
    {hookSpecificOutput: {hookEventName: 'PreToolUse'}},
  ])
})

it.each([
  ['auto', 'auto'],
  ['auto-accept-edits', 'acceptEdits'],
  ['supervised', 'default'],
] as const)(
  'under %s, starts claude in its %s mode, with the hooks and cards kept',
  (mode, claudeMode) => {
    const {folders} = trees()

    const options = permissionOptions(
      {
        permissionMode: mode,
        ...folders,
        vendorProgram: {program: null, configDir: folders.configDir},
      },
      {current: null},
      NO_MCP_TOOLS
    )

    expect(options.permissionMode).toBe(claudeMode)
    expect(options.canUseTool).toBeTypeOf('function')
    expect(options.hooks?.PreToolUse?.map(({matcher}) => matcher)).toEqual([
      'Read|Glob|Grep',
      'Write|Edit|NotebookEdit',
    ])
  }
)

it.each(['auto', 'auto-accept-edits'] as const)(
  'under %s, lets an MCP tool its server marks read-only run without asking, and leaves any other to its card',
  async mode => {
    const {folders} = trees()

    const {hooks} = permissionOptions(
      {
        permissionMode: mode,
        ...folders,
        vendorProgram: {program: null, configDir: folders.configDir},
      },
      {current: null},
      {isReadOnly: async toolName => toolName === 'mcp__fake-tools__peek'}
    )

    const [hook] =
      hooks?.PreToolUse?.find(({matcher}) => matcher === 'mcp__.*')?.hooks ?? []

    async function decided(toolName: string) {
      return hook?.(
        {
          hook_event_name: 'PreToolUse',
          session_id: 's',
          transcript_path: '/t',
          cwd: '/',
          tool_name: toolName,
          tool_input: {},
          tool_use_id: 'u',
        },
        'u',
        {signal: new AbortController().signal}
      )
    }

    expect(await decided('mcp__fake-tools__peek')).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'allow',
      },
    })
    expect(await decided('mcp__fake-tools__poke')).toEqual({
      hookSpecificOutput: {hookEventName: 'PreToolUse'},
    })
  }
)

it('under Full access, starts claude bypassing every permission with no card, and a hook that refuses only an edit into another Branch’s Working copy', async () => {
  const {folders, tree, other, branch} = trees()

  const options = permissionOptions(
    {
      permissionMode: 'full-access',
      ...folders,
      vendorProgram: {program: null, configDir: folders.configDir},
    },
    {current: null},
    NO_MCP_TOOLS
  )

  const hookAnswer = hooksAnswering(options.hooks)
  const noDecision = [{hookSpecificOutput: {hookEventName: 'PreToolUse'}}]

  expect(options).toMatchObject({
    permissionMode: 'bypassPermissions',
    allowDangerouslySkipPermissions: true,
  })
  expect(options.canUseTool).toBeUndefined()
  expect(options.hooks?.PreToolUse?.map(({matcher}) => matcher)).toEqual([
    'Write|Edit|NotebookEdit',
  ])
  expect(await hookAnswer('Edit', path.join(branch, 'a.txt'))).toEqual([
    {hookSpecificOutput: {hookEventName: 'PreToolUse', ...refusal(tree)}},
  ])
  expect(await hookAnswer('Write', path.join(other, 'a.txt'))).toEqual(
    noDecision
  )
  expect(await hookAnswer('Write', path.join(tree, 'a.txt'))).toEqual(
    noDecision
  )
  expect(await hookAnswer('Write', path.join(os.homedir(), '.zshrc'))).toEqual(
    noDecision
  )
})

it('under Auto, brings a call the Reviewer hands over to the usual card, at its tool call', async () => {
  const {folders, tree} = trees()
  const events: ApprovalEvent[] = []
  const approvals = createApprovals()

  const asking = {
    current: approvals.forReply(
      {treeId: 't', replyId: 'r', grants: [], workingCopy: tree},
      event => {
        events.push(event)

        if (event.type === 'APPROVAL_REQUESTED') {
          // Once the card waits for its answer.
          queueMicrotask(() => approvals.answer(event.approvalId, 'allow-once'))
        }
      }
    ),
  }

  const {canUseTool} = permissionOptions(
    {
      permissionMode: 'auto',
      ...folders,
      vendorProgram: {program: null, configDir: folders.configDir},
    },
    asking,
    NO_MCP_TOOLS
  )

  const answer = await canUseTool?.(
    'Bash',
    {command: 'git push --force'},
    {signal: new AbortController().signal, toolUseID: 'u', requestId: 'q'}
  )

  expect(answer).toMatchObject({behavior: 'allow'})
  expect(events.map(event => event.type)).toEqual([
    'APPROVAL_REQUESTED',
    'APPROVAL_RESOLVED',
  ])
  expect(events[0]).toMatchObject({
    toolCallId: 'u',
    action: {kind: 'command', command: 'git push --force'},
  })
})

it("names the Subagent asking on its card, in place of the call's tool call", async () => {
  const {folders, tree} = trees()
  const events: ApprovalEvent[] = []
  const approvals = createApprovals()

  const asking = {
    current: approvals.forReply(
      {treeId: 't', replyId: 'r', grants: [], workingCopy: tree},
      event => {
        events.push(event)

        if (event.type === 'APPROVAL_REQUESTED') {
          queueMicrotask(() => approvals.answer(event.approvalId, 'allow-once'))
        }
      }
    ),
  }

  const {canUseTool} = permissionOptions(
    {
      permissionMode: 'auto',
      ...folders,
      vendorProgram: {program: null, configDir: folders.configDir},
    },
    asking,
    NO_MCP_TOOLS
  )

  await canUseTool?.(
    'Write',
    {file_path: path.join(tree, 'a.txt'), content: 'a'},
    {
      signal: new AbortController().signal,
      toolUseID: 'u',
      requestId: 'q',
      agentID: 'task-1',
    }
  )

  const requested = events.find(event => event.type === 'APPROVAL_REQUESTED')

  expect(requested).toMatchObject({subagentId: 'task-1'})
  expect(requested).not.toHaveProperty('toolCallId')
})
