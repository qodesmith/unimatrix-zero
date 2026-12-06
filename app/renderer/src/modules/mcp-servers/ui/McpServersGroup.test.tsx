import {ConnectionsProvider} from '#modules/connections/main'
import {CAPABILITIES} from '#modules/test-providers/main'
import {Toaster} from '#shadcn/ui/sonner'
import {toast} from 'sonner'
import {afterEach, expect, it, onTestFinished} from 'vitest'
import {render} from 'vitest-browser-react'
import {page} from 'vitest/browser'

import {fakeMain, localEntry, webEntry} from '../fake-main'
import {McpServersGroup} from './McpServersGroup'
import {McpServersProvider} from './McpServersProvider'

afterEach(() => {
  toast.dismiss()
})

async function renderGroup(
  saved: Parameters<typeof fakeMain>[0] = {},
  openTreeId: string | null = null
) {
  const main = fakeMain(saved)
  globalThis.window.uz = main

  await render(
    <ConnectionsProvider>
      <McpServersProvider>
        <McpServersGroup openTreeId={openTreeId} />
        <Toaster />
      </McpServersProvider>
    </ConnectionsProvider>
  )

  return main
}

function group() {
  return page.getByRole('group', {name: 'MCP servers'})
}

function entry(name: string) {
  return group().getByRole('region', {name})
}

it('lists each entry with what it runs under the library’s note, and its switch saves “On in new Trees”', async () => {
  const main = await renderGroup({
    entries: [localEntry(), webEntry({onInNewTrees: false})],
  })

  await expect
    .element(group())
    .toHaveAccessibleDescription(
      'Editing an entry reaches every Tree that uses it. ‘On in new Trees’ affects only Trees created later.'
    )
  await expect
    .element(entry('Files').getByText('npx -y files-server'))
    .toBeVisible()
  await expect
    .element(entry('Calendar').getByText('https://example.com/mcp'))
    .toBeVisible()
  await expect
    .element(entry('Files').getByRole('switch', {name: 'On in new Trees'}))
    .toBeChecked()

  const calendarSwitch = entry('Calendar').getByRole('switch', {
    name: 'On in new Trees',
  })

  await expect.element(calendarSwitch).not.toBeChecked()

  await calendarSwitch.click()

  await expect.element(calendarSwitch).toBeChecked()
  expect(main.sent).toEqual([
    {type: 'mcp-server.set-on-in-new-trees', id: 'calendar', on: true},
  ])
})

function dialog() {
  return page.getByRole('dialog')
}

it('says in an SSE entry and in the form which Providers can use SSE, from their capabilities, until every Provider can', async () => {
  const main = await renderGroup({
    entries: [
      webEntry({
        transport: {type: 'sse', url: 'https://example.com/sse', headers: {}},
      }),
      localEntry(),
    ],
  })

  const claudeOnly = 'Works with Claude only. ChatGPT can’t use it.'

  await expect.element(entry('Calendar').getByText(claudeOnly)).toBeVisible()
  expect(entry('Files').getByText(claudeOnly).query()).toBeNull()

  await group().getByRole('button', {name: 'Add MCP server'}).click()

  const sseKind = dialog().getByRole('radio', {
    name: 'A web address of the older SSE kind',
  })

  await expect.element(sseKind).toHaveAccessibleDescription(claudeOnly)

  main.publish({
    type: 'PROVIDER_STATUS',
    provider: 'chatgpt',
    status: 'ready',
    account: null,
    capabilities: {...CAPABILITIES.chatgpt, sseMcp: true},
  })

  await expect
    .element(sseKind)
    .toHaveAccessibleDescription('Some older services still work this way.')
  expect(
    entry('Calendar')
      .getByText(/Works with|can’t use it/u)
      .query()
  ).toBeNull()
})

it('says in a local server’s entry that it needs a program this computer doesn’t have, naming it, with nothing to turn off', async () => {
  await renderGroup({
    entries: [localEntry(), webEntry()],
    missingPrograms: [{serverId: 'files', program: 'npx'}],
  })

  await expect
    .element(
      entry('Files').getByText(
        'Files needs npx, a program this computer doesn’t have.'
      )
    )
    .toBeVisible()
  expect(
    entry('Calendar')
      .getByText(/a program this computer doesn’t have/u)
      .query()
  ).toBeNull()
  expect(
    group().getByRole('button', {name: 'Turn off in this Tree'}).query()
  ).toBeNull()
})

function review() {
  return page.getByRole('alertdialog')
}

function toastWith(text: string) {
  return page.getByText(text, {exact: true})
}

it('adds a web server at once, and its toast turns it on in the open Tree', async () => {
  const treeId = crypto.randomUUID()
  const main = await renderGroup({}, treeId)

  await group().getByRole('button', {name: 'Add MCP server'}).click()
  await dialog().getByRole('textbox', {name: 'Name'}).fill('Calendar')
  await dialog().getByRole('radio', {name: 'A web address'}).click()

  const add = dialog().getByRole('button', {name: 'Add', exact: true})
  const address = dialog().getByRole('textbox', {name: 'Address'})

  await address.fill('example.com')
  await expect.element(add).toBeDisabled()
  await address.fill('https://example.com/mcp')
  await dialog().getByRole('button', {name: 'Add header'}).click()

  const header = dialog().getByRole('group', {name: 'Headers 1'})

  await header.getByRole('textbox', {name: 'Name'}).fill('Authorization')
  await header.getByRole('textbox', {name: 'Value'}).fill('Bearer abc')
  await add.click()

  await expect.element(dialog()).not.toBeInTheDocument()
  await expect.element(entry('Calendar')).toBeVisible()
  await expect.element(toastWith('Added “Calendar”')).toBeVisible()
  await expect
    .element(
      toastWith('It’s on in new Trees, and off in the Trees you already made.')
    )
    .toBeVisible()

  await page.getByRole('button', {name: 'Turn on in this Tree'}).click()

  await expect
    .poll(() => main.sent)
    .toEqual([
      {
        type: 'mcp-server.add',
        servers: [
          {
            name: 'Calendar',
            transport: {
              type: 'http',
              url: 'https://example.com/mcp',
              headers: {Authorization: 'Bearer abc'},
            },
          },
        ],
      },
      {type: 'tree.set-mcp-server', treeId, serverId: 'calendar', on: true},
    ])
})

it('offers no “Turn on in this Tree” while no Tree is open', async () => {
  const {name, transport} = webEntry()

  await renderGroup({
    imports: {codex: {servers: [{name, transport}], dropped: [], file: '/x'}},
  })

  await group().getByRole('button', {name: 'Import from Codex'}).click()

  await expect.element(toastWith('Added “Calendar”')).toBeVisible()
  expect(
    page.getByRole('button', {name: 'Turn on in this Tree'}).query()
  ).toBeNull()
})

async function fillInLocalServer() {
  await group().getByRole('button', {name: 'Add MCP server'}).click()
  await dialog().getByRole('textbox', {name: 'Name'}).fill('Files')
  await dialog().getByRole('textbox', {name: 'Program'}).fill('npx')
  await dialog()
    .getByRole('textbox', {name: 'Arguments'})
    .fill('-y\n\nfiles-server\n')
  await dialog().getByRole('button', {name: 'Add', exact: true}).click()
}

it('reviews a local server typed in by hand before adding it: Cancel goes back to the form as typed, adding nothing, and Add adds it', async () => {
  const main = await renderGroup()

  await fillInLocalServer()

  await expect
    .element(review().getByRole('heading'))
    .toHaveTextContent('Add this MCP server?')
  await expect
    .element(review().getByRole('listitem', {name: 'Files'}))
    .toMatchTextContent('Runs the program npx, given -y files-server')
  await review().getByRole('button', {name: 'Cancel'}).click()
  await expect.element(review()).not.toBeInTheDocument()
  await expect
    .element(dialog().getByRole('textbox', {name: 'Name'}))
    .toHaveValue('Files')
  await expect
    .element(dialog().getByRole('textbox', {name: 'Program'}))
    .toHaveValue('npx')
  expect(main.sent).toEqual([])

  await dialog().getByRole('button', {name: 'Add', exact: true}).click()
  await review().getByRole('button', {name: 'Add'}).click()

  await expect.element(review()).not.toBeInTheDocument()
  await expect.element(toastWith('Added “Files”')).toBeVisible()
  expect(main.sent).toEqual([
    {
      type: 'mcp-server.add',
      servers: [
        {
          name: 'Files',
          transport: {
            type: 'stdio',
            command: 'npx',
            args: ['-y', 'files-server'],
            env: {},
          },
        },
      ],
    },
  ])
})

async function shortWindow() {
  await page.viewport(1280, 480)
  onTestFinished(async () => page.viewport(1280, 800))
}

it('keeps the form’s Add in view in a short window, scrolling the fields instead', async () => {
  await shortWindow()
  await renderGroup()

  await group().getByRole('button', {name: 'Add MCP server'}).click()

  const last = dialog().getByRole('button', {name: 'Add variable'})
  await expect.element(last).toBeVisible()
  last.element().scrollIntoView()

  await expect.element(last).toBeInViewport()
  await expect
    .element(dialog().getByRole('button', {name: 'Add', exact: true}))
    .toBeInViewport()
})

it('keeps the review’s Add in view in a short window, scrolling the servers instead', async () => {
  await shortWindow()

  const servers = Array.from({length: 20}, (_, at) => {
    const {name, transport} = localEntry()

    return {name: `${name} ${at + 1}`, transport}
  })

  await renderGroup({
    imports: {
      'claude-code': {servers, dropped: [], file: '/home/sam/.claude.json'},
    },
  })

  await group().getByRole('button', {name: 'Import from Claude Code'}).click()

  const first = review().getByRole('listitem', {name: 'Files 1'})
  await expect.element(first).toBeVisible()
  first.element().scrollIntoView()

  await expect.element(first).toBeInViewport()
  await expect
    .element(review().getByRole('button', {name: 'Add'}))
    .toBeInViewport()
})

it('reviews a whole import that holds a local server, with what was dropped, and adds it all on Add', async () => {
  const files = localEntry()
  const calendar = webEntry()

  const servers = [
    {name: files.name, transport: files.transport},
    {name: calendar.name, transport: calendar.transport},
  ]

  const main = await renderGroup({
    imports: {
      'claude-code': {
        servers,
        dropped: [{server: 'Drive', what: 'its OAuth client id'}],
        file: '/home/sam/.claude.json',
      },
    },
  })

  await group().getByRole('button', {name: 'Import from Claude Code'}).click()

  await expect
    .element(review().getByRole('heading'))
    .toHaveTextContent('Add these 2 MCP servers?')
  await expect
    .element(review().getByRole('listitem', {name: 'Files'}))
    .toMatchTextContent('Runs the program npx, given -y files-server')
  await expect
    .element(review().getByRole('listitem', {name: 'Calendar'}))
    .toMatchTextContent('Connects to https://example.com/mcp')
  await expect
    .element(review().getByRole('region', {name: 'Left out'}))
    .toMatchTextContent('Drive: its OAuth client id')

  await review().getByRole('button', {name: 'Add'}).click()

  await expect.element(toastWith('Added 2 MCP servers')).toBeVisible()
  await expect.element(entry('Files')).toBeVisible()
  await expect.element(entry('Calendar')).toBeVisible()
  expect(main.sent).toEqual([
    {type: 'mcp-server.import', from: 'claude-code'},
    {type: 'mcp-server.add', servers},
  ])
})

it('adds an import with no local server at once, and its toast says what was dropped', async () => {
  const main = await renderGroup({
    imports: {
      codex: {
        servers: [{name: 'Calendar', transport: webEntry().transport}],
        dropped: [{server: 'Calendar', what: 'its bearer token variable'}],
        file: '/home/sam/.codex/config.toml',
      },
    },
  })

  await group().getByRole('button', {name: 'Import from Codex'}).click()

  await expect
    .element(
      toastWith(
        'It’s on in new Trees, and off in the Trees you already made. Left out of “Calendar”: its bearer token variable.'
      )
    )
    .toBeVisible()
  expect(review().query()).toBeNull()
  expect(main.sent.map(command => command.type)).toEqual([
    'mcp-server.import',
    'mcp-server.add',
  ])
})

it('says when an import finds nothing to add, naming the file it read, or that the program isn’t set up', async () => {
  const main = await renderGroup({
    imports: {
      codex: {
        servers: [],
        dropped: [{server: 'Drive', what: 'its OAuth client id'}],
        file: '/home/sam/.codex/config.toml',
      },
    },
  })

  await group().getByRole('button', {name: 'Import from Codex'}).click()

  await expect
    .element(group().getByRole('status'))
    .toHaveTextContent(
      'Found no MCP servers to add in /home/sam/.codex/config.toml. Left out of “Drive”: its OAuth client id.'
    )

  await group().getByRole('button', {name: 'Import from Claude Code'}).click()

  await expect
    .element(group().getByRole('status'))
    .toHaveTextContent(
      'Claude Code isn’t set up on this computer, so there was nothing to import.'
    )
  expect(main.sent.map(command => command.type)).toEqual([
    'mcp-server.import',
    'mcp-server.import',
  ])
})

it('says that servers Claude Code keeps for a single project aren’t imported, when a Claude Code import finds nothing', async () => {
  await renderGroup({
    imports: {
      'claude-code': {
        servers: [],
        dropped: [],
        file: '/home/sam/.claude.json',
      },
    },
  })

  await group().getByRole('button', {name: 'Import from Claude Code'}).click()

  await expect
    .element(group().getByRole('status'))
    .toHaveTextContent(
      'Found no MCP servers to add in /home/sam/.claude.json. Servers Claude Code keeps for a single project aren’t imported.'
    )
})

it('says why main refused an import', async () => {
  await renderGroup({refuses: ['mcp-server.import']})

  await group().getByRole('button', {name: 'Import from Codex'}).click()

  await expect
    .element(group().getByRole('alert'))
    .toHaveTextContent('The disk is full.')
})

it('keeps the review open with main’s refusal', async () => {
  const main = await renderGroup({
    refuses: ['mcp-server.add'],
    imports: {
      codex: {
        servers: [{name: 'Files', transport: localEntry().transport}],
        dropped: [],
        file: '/x',
      },
    },
  })

  await group().getByRole('button', {name: 'Import from Codex'}).click()
  await review().getByRole('button', {name: 'Add'}).click()

  await expect
    .element(review().getByRole('alert'))
    .toHaveTextContent('The disk is full.')
  expect(main.sent.map(command => command.type)).toEqual([
    'mcp-server.import',
    'mcp-server.add',
  ])
})

it('edits an entry from its own values, keeping its id', async () => {
  const main = await renderGroup({
    entries: [
      localEntry({
        transport: {
          type: 'stdio',
          command: 'npx',
          args: ['files-server'],
          env: {TOKEN: 'abc'},
        },
      }),
    ],
  })

  await entry('Files').getByRole('button', {name: 'Edit'}).click()

  const variable = dialog().getByRole('group', {
    name: 'Environment variables 1',
  })

  await expect
    .element(variable.getByRole('textbox', {name: 'Name'}))
    .toHaveValue('TOKEN')
  await variable.getByRole('textbox', {name: 'Value'}).fill('xyz')
  await dialog().getByRole('button', {name: 'Save'}).click()

  await expect.element(dialog()).not.toBeInTheDocument()
  expect(main.sent).toEqual([
    {
      type: 'mcp-server.update',
      id: 'files',
      name: 'Files',
      transport: {
        type: 'stdio',
        command: 'npx',
        args: ['files-server'],
        env: {TOKEN: 'xyz'},
      },
    },
  ])
})

it('deletes an entry after asking, Cancel keeping it', async () => {
  const main = await renderGroup({entries: [localEntry()]})

  await entry('Files').getByRole('button', {name: 'Delete…'}).click()
  await review().getByRole('button', {name: 'Cancel'}).click()
  await expect.element(review()).not.toBeInTheDocument()
  expect(main.sent).toEqual([])

  await entry('Files').getByRole('button', {name: 'Delete…'}).click()
  await review().getByRole('button', {name: 'Delete'}).click()

  await expect.element(entry('Files')).not.toBeInTheDocument()
  expect(main.sent).toEqual([{type: 'mcp-server.delete', id: 'files'}])
})
