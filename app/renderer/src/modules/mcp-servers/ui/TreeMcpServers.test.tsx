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
    <McpServersProvider>
      <TreeMcpServers treeId={treeId} mcpServerIds={mcpServerIds} />
    </McpServersProvider>
  )

  return main
}

function group() {
  return page.getByRole('group', {name: 'MCP servers'})
}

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

it('says an SSE server works with Claude only, on a row switched off too', async () => {
  await renderGroup({
    entries: [
      webEntry({
        transport: {type: 'sse', url: 'https://example.com/sse', headers: {}},
      }),
      localEntry(),
    ],
  })

  await expect
    .element(group().getByText('Works with Claude only. ChatGPT can’t use it.'))
    .toBeVisible()
  expect(
    group()
      .getByText(/Claude only/u)
      .all()
  ).toHaveLength(1)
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

it('forgets a deleted server’s status, so a new entry under its id starts without it', async () => {
  const main = await renderGroup(
    {
      entries: [localEntry()],
      status: [
        {
          type: 'MCP_SERVER_STATUS',
          provider: 'claude',
          serverId: 'files',
          status: 'failed',
          message: 'npx: command not found',
        },
      ],
    },
    ['files']
  )

  const failed = group().getByText(/couldn’t start/u)

  await expect.element(failed).toBeVisible()

  main.publish({type: 'MCP_SERVERS_CHANGED', mcpServers: {entries: []}})
  main.publish({
    type: 'MCP_SERVERS_CHANGED',
    mcpServers: {entries: [localEntry()]},
  })

  await expect
    .element(group().getByRole('switch', {name: 'Files'}))
    .toBeVisible()
  await expect.element(failed).not.toBeInTheDocument()
})

it('forgets an edited server’s status when its settings change, and keeps it through a rename', async () => {
  const main = await renderGroup(
    {
      entries: [localEntry()],
      status: [
        {
          type: 'MCP_SERVER_STATUS',
          provider: 'claude',
          serverId: 'files',
          status: 'failed',
          message: 'npx: command not found',
        },
      ],
    },
    ['files']
  )

  const failed = group().getByText(/couldn’t start/u)

  await expect.element(failed).toBeVisible()

  main.publish({
    type: 'MCP_SERVERS_CHANGED',
    mcpServers: {entries: [localEntry({name: 'My files'})]},
  })

  await expect
    .element(group().getByRole('switch', {name: 'My files'}))
    .toBeVisible()
  await expect.element(failed).toBeVisible()

  main.publish({
    type: 'MCP_SERVERS_CHANGED',
    mcpServers: {
      entries: [
        localEntry({
          name: 'My files',
          transport: {
            type: 'stdio',
            command: 'bunx',
            args: ['files-server'],
            env: {},
          },
        }),
      ],
    },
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
