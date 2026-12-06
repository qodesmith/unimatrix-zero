import type {ProviderStatus} from '@uz/contract/providers'

import {ConnectionsProvider} from '#modules/connections/main'
import {CAPABILITIES} from '#modules/test-providers/main'
import {expect, it} from 'vitest'
import {render} from 'vitest-browser-react'
import {page} from 'vitest/browser'

import {fakeMain, localEntry, webEntry} from '../fake-main'
import {McpServersProvider} from './McpServersProvider'
import {TreeMcpServers} from './TreeMcpServers'

const treeId = crypto.randomUUID()

async function renderGroup(
  saved: Parameters<typeof fakeMain>[0],
  mcpServerIds: string[] = []
) {
  const main = fakeMain(saved)
  globalThis.window.uz = main

  await render(
    <ConnectionsProvider>
      <McpServersProvider>
        <TreeMcpServers treeId={treeId} mcpServerIds={mcpServerIds} />
      </McpServersProvider>
    </ConnectionsProvider>
  )

  return main
}

function group() {
  return page.getByRole('group', {name: 'MCP servers'})
}

function providerStatus(
  provider: ProviderStatus['provider'],
  capabilities: ProviderStatus['capabilities']
): ProviderStatus {
  return {provider, status: 'ready', account: null, capabilities}
}

const sseEntry = webEntry({
  transport: {type: 'sse', url: 'https://example.com/sse', headers: {}},
})

it('has a switch for each library entry, on where the Tree holds its id, and a flip sends that one server', async () => {
  const main = await renderGroup({entries: [localEntry(), webEntry()]}, [
    'files',
  ])

  await expect
    .element(group().getByRole('switch', {name: 'Files'}))
    .toBeChecked()
  await expect
    .element(group().getByRole('switch', {name: 'Calendar'}))
    .not.toBeChecked()

  await group().getByRole('switch', {name: 'Calendar'}).click()

  await expect
    .poll(() => main.sent)
    .toEqual([
      {type: 'tree.set-mcp-server', treeId, serverId: 'calendar', on: true},
    ])
})

it('says why main refused a flip', async () => {
  await renderGroup({
    entries: [webEntry()],
    refuses: ['tree.set-mcp-server'],
  })

  await group().getByRole('switch', {name: 'Calendar'}).click()

  await expect
    .element(group().getByRole('alert'))
    .toHaveTextContent('The disk is full.')
})

it('points to Settings while the library is empty', async () => {
  await renderGroup({})

  await expect
    .element(
      group().getByText(
        'No MCP servers yet. Add them in Settings → Tools, then turn them on here.'
      )
    )
    .toBeVisible()
})

it('says an SSE server works only on the Providers whose capabilities allow it, on a row switched off too, and drops the note once every Provider can use it', async () => {
  const main = await renderGroup({entries: [sseEntry, localEntry()]})

  const notes = group().getByText(/Works with|can’t use it/u)

  await expect
    .element(group().getByText('Works with Claude only. ChatGPT can’t use it.'))
    .toBeVisible()
  expect(notes.all()).toHaveLength(1)

  main.publish({
    type: 'PROVIDER_STATUS',
    ...providerStatus('chatgpt', {...CAPABILITIES.chatgpt, sseMcp: true}),
  })

  await expect.element(notes).not.toBeInTheDocument()
})

it('names in an SSE server’s note only the Providers whose capabilities are known', async () => {
  await renderGroup({
    entries: [sseEntry],
    providers: [
      providerStatus('claude', null),
      providerStatus('chatgpt', CAPABILITIES.chatgpt),
    ],
  })

  await expect
    .element(group().getByText('ChatGPT can’t use it.', {exact: true}))
    .toBeVisible()
  expect(
    group()
      .getByText(/Works with/u)
      .query()
  ).toBeNull()
})

it('says, per Provider, that a server couldn’t start with its message, and keeps only each one’s newest status', async () => {
  const main = await renderGroup(
    {
      entries: [localEntry(), webEntry()],
      status: [
        {
          type: 'MCP_SERVER_STATUS',
          provider: 'chatgpt',
          serverId: 'files',
          status: 'failed',
          message: 'npx: command not found',
        },
        {
          type: 'MCP_SERVER_STATUS',
          provider: 'claude',
          serverId: 'files',
          status: 'connected',
        },
      ],
    },
    ['files']
  )

  const failed = group().getByText(
    'Files couldn’t start on ChatGPT: npx: command not found'
  )

  await expect.element(failed).toBeVisible()
  expect(
    group()
      .getByText(/couldn’t start/u)
      .all()
  ).toHaveLength(1)

  main.publish({
    type: 'MCP_SERVER_STATUS',
    provider: 'chatgpt',
    serverId: 'files',
    status: 'connected',
  })

  await expect.element(failed).not.toBeInTheDocument()
})

it('takes the statuses main sends with each change to the library in place of its own', async () => {
  const failing = {
    type: 'MCP_SERVER_STATUS',
    provider: 'claude',
    serverId: 'files',
    status: 'failed',
    message: 'npx: command not found',
  } as const

  const main = await renderGroup({entries: [localEntry()], status: [failing]}, [
    'files',
  ])

  const failed = group().getByText(/couldn’t start/u)

  await expect.element(failed).toBeVisible()

  main.publish({
    type: 'MCP_SERVERS_CHANGED',
    mcpServers: {entries: [localEntry({name: 'My files'})]},
    mcpServerStatus: [failing],
    missingPrograms: [],
  })

  await expect
    .element(group().getByRole('switch', {name: 'My files'}))
    .toBeVisible()
  await expect.element(failed).toBeVisible()

  main.publish({
    type: 'MCP_SERVERS_CHANGED',
    mcpServers: {entries: [localEntry({name: 'My files'})]},
    mcpServerStatus: [],
    missingPrograms: [],
  })

  await expect.element(failed).not.toBeInTheDocument()
})

it('asks the user to sign in for the Provider that needs it, waits on their browser, and says why main refused', async () => {
  const main = await renderGroup(
    {
      entries: [webEntry()],
      status: [
        {
          type: 'MCP_SERVER_STATUS',
          provider: 'claude',
          serverId: 'calendar',
          status: 'needs-sign-in',
        },
      ],
    },
    ['calendar']
  )

  const signIn = group().getByRole('button', {name: 'Sign in'})

  await expect
    .element(group().getByText('Claude needs you to sign in to Calendar.'))
    .toBeVisible()

  await signIn.click()

  await expect
    .element(
      group().getByText(
        'Finish signing in on the page that opened in your browser.'
      )
    )
    .toBeVisible()
  await expect.element(signIn).toBeDisabled()
  expect(main.sent).toEqual([
    {type: 'mcp-server.sign-in', serverId: 'calendar', provider: 'claude'},
  ])

  main.finishSignIn({
    ok: false,
    error: {code: 'handler-failed', message: 'The page was closed.'},
  })

  await expect
    .element(group().getByRole('alert'))
    .toHaveTextContent('Signing in didn’t finish: The page was closed.')
  await expect.element(signIn).toBeEnabled()
})

it('cancels a sign-in that waits on the browser, showing no refusal for it', async () => {
  const main = await renderGroup(
    {
      entries: [webEntry()],
      status: [
        {
          type: 'MCP_SERVER_STATUS',
          provider: 'chatgpt',
          serverId: 'calendar',
          status: 'needs-sign-in',
        },
      ],
    },
    ['calendar']
  )

  await group().getByRole('button', {name: 'Sign in'}).click()
  await group().getByRole('button', {name: 'Cancel'}).click()

  await expect
    .element(group().getByText('ChatGPT needs you to sign in to Calendar.'))
    .toBeVisible()
  await expect
    .element(group().getByRole('button', {name: 'Sign in'}))
    .toBeEnabled()
  expect(group().getByRole('button', {name: 'Cancel'}).query()).toBeNull()
  expect(group().getByRole('alert').query()).toBeNull()
  expect(main.sent).toEqual([
    {type: 'mcp-server.sign-in', serverId: 'calendar', provider: 'chatgpt'},
    {
      type: 'mcp-server.cancel-sign-in',
      serverId: 'calendar',
      provider: 'chatgpt',
    },
  ])
})

it('shows a server’s sign-in and failure notes only where this Tree has the server on', async () => {
  await renderGroup(
    {
      entries: [localEntry(), webEntry()],
      status: [
        {
          type: 'MCP_SERVER_STATUS',
          provider: 'chatgpt',
          serverId: 'files',
          status: 'failed',
        },
        {
          type: 'MCP_SERVER_STATUS',
          provider: 'claude',
          serverId: 'calendar',
          status: 'needs-sign-in',
        },
      ],
    },
    ['files']
  )

  await expect
    .element(group().getByText('Files couldn’t start on ChatGPT.'))
    .toBeVisible()
  expect(
    group()
      .getByText(/needs you to sign in/u)
      .query()
  ).toBeNull()
  expect(group().getByRole('button', {name: 'Sign in'}).query()).toBeNull()
})

it('offers Sign in only on a Provider whose capabilities include signing in to a server, and still says it needs a sign-in on one without', async () => {
  await renderGroup(
    {
      entries: [webEntry()],
      providers: [
        providerStatus('claude', CAPABILITIES.claude),
        providerStatus('chatgpt', {...CAPABILITIES.chatgpt, mcpOAuth: false}),
      ],
      status: [
        {
          type: 'MCP_SERVER_STATUS',
          provider: 'claude',
          serverId: 'calendar',
          status: 'needs-sign-in',
        },
        {
          type: 'MCP_SERVER_STATUS',
          provider: 'chatgpt',
          serverId: 'calendar',
          status: 'needs-sign-in',
        },
      ],
    },
    ['calendar']
  )

  await expect
    .element(group().getByText('ChatGPT needs you to sign in to Calendar.'))
    .toBeVisible()
  await expect
    .element(group().getByText('Claude needs you to sign in to Calendar.'))
    .toBeVisible()
  expect(group().getByRole('button', {name: 'Sign in'}).all()).toHaveLength(1)
})

it('says a local server needs a program this computer doesn’t have, naming it, and on a row switched on offers to turn it off in this Tree, saying why main refused', async () => {
  const weather = localEntry({
    id: 'weather',
    name: 'Weather',
    transport: {
      type: 'stdio',
      command: 'pipx',
      args: ['run', 'weather'],
      env: {},
    },
  })

  const main = await renderGroup(
    {
      entries: [localEntry(), weather],
      missingPrograms: [
        {serverId: 'files', program: 'npx'},
        {serverId: 'weather', program: 'pipx'},
      ],
      refuses: ['tree.set-mcp-server'],
    },
    ['files']
  )

  await expect
    .element(
      group().getByText(
        'Files needs npx, a program this computer doesn’t have.'
      )
    )
    .toBeVisible()
  await expect
    .element(
      group().getByText(
        'Weather needs pipx, a program this computer doesn’t have.'
      )
    )
    .toBeVisible()

  const turnOff = group().getByRole('button', {name: 'Turn off in this Tree'})

  expect(turnOff.all()).toHaveLength(1)

  await turnOff.click()

  await expect
    .poll(() => main.sent)
    .toEqual([
      {type: 'tree.set-mcp-server', treeId, serverId: 'files', on: false},
    ])
  await expect
    .element(group().getByRole('alert'))
    .toHaveTextContent('The disk is full.')
})
