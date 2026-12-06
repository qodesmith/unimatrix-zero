import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {beforeEach, describe, expect, it} from 'vitest'

import {importMcpServers} from './import'

let home: string

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-mcp-import-'))
})

function write(file: string, text: string) {
  fs.mkdirSync(path.dirname(file), {recursive: true})
  fs.writeFileSync(file, text)

  return file
}

describe('from Claude Code', () => {
  it('copies the user’s own servers, resolving each variable from the login shell, and lists what the library can’t hold', async () => {
    const file = write(
      path.join(home, '.claude.json'),
      JSON.stringify({
        projects: {'/work': {mcpServers: {project: {command: 'x'}}}},
        mcpServers: {
          github: {
            command: `\${TOOLS:-npx}`,
            args: ['-y', `\${PACKAGE}`],
            env: {GITHUB_TOKEN: `\${GITHUB_TOKEN}`, MODE: 'ro'},
            timeout: 5000,
            alwaysLoad: true,
          },
          linear: {
            type: 'streamable-http',
            url: `https://\${HOST}/mcp`,
            headers: {Authorization: `Bearer \${LINEAR_KEY}`},
            oauth: {clientId: 'abc'},
            headersHelper: '/bin/make-headers',
            color: 'blue',
          },
          events: {type: 'sse', url: 'https://events.test/sse'},
          live: {type: 'ws', url: 'wss://live.test'},
        },
      })
    )

    const result = await importMcpServers('claude-code', {
      home,
      env: {GITHUB_TOKEN: 'ghp_1', HOST: 'mcp.linear.app'},
    })

    expect(result).toEqual({
      file,
      servers: [
        {
          name: 'github',
          transport: {
            type: 'stdio',
            command: 'npx',
            args: ['-y', `\${PACKAGE}`],
            env: {GITHUB_TOKEN: 'ghp_1', MODE: 'ro'},
          },
        },
        {
          name: 'linear',
          transport: {
            type: 'http',
            url: 'https://mcp.linear.app/mcp',
            headers: {Authorization: `Bearer \${LINEAR_KEY}`},
          },
        },
        {
          name: 'events',
          transport: {type: 'sse', url: 'https://events.test/sse', headers: {}},
        },
      ],
      dropped: [
        {server: 'github', what: 'Its time limit (timeout)'},
        {server: 'github', what: 'Loading its tools up front (alwaysLoad)'},
        {
          server: 'github',
          what: 'The value of PACKAGE, which your login shell doesn’t set',
        },
        {server: 'linear', what: 'Its sign-in settings (oauth)'},
        {
          server: 'linear',
          what: 'The program that makes its headers (headersHelper)',
        },
        {server: 'linear', what: 'Its “color” setting'},
        {
          server: 'linear',
          what: 'The value of LINEAR_KEY, which your login shell doesn’t set',
        },
        {
          server: 'live',
          what: 'The whole server: the app can’t use a WebSocket server (ws)',
        },
      ],
    })
  })

  it('reads the file in the folder CLAUDE_CONFIG_DIR names, and finds nothing when there is no file', async () => {
    const folder = path.join(home, 'claude-config')

    const file = write(
      path.join(folder, '.claude.json'),
      JSON.stringify({mcpServers: {docs: {command: 'docs-server'}}})
    )

    expect(
      await importMcpServers('claude-code', {
        home,
        env: {CLAUDE_CONFIG_DIR: folder},
      })
    ).toEqual({
      file,
      servers: [
        {
          name: 'docs',
          transport: {type: 'stdio', command: 'docs-server', args: [], env: {}},
        },
      ],
      dropped: [],
    })
    expect(await importMcpServers('claude-code', {home, env: {}})).toEqual({
      servers: [],
      dropped: [],
      file: null,
    })
  })
})

describe('from Codex', () => {
  it('copies the user’s own servers, taking named variables from the login shell, skipping those turned off, and lists what the library can’t hold', async () => {
    const file = write(
      path.join(home, '.codex', 'config.toml'),
      [
        'model = "gpt-5"',
        '[mcp_servers.github]',
        'command = "npx"',
        `args = ["-y", "\${PACKAGE}"]`,
        'env = { MODE = "ro" }',
        'env_vars = ["GITHUB_TOKEN", { name = "ORG", source = "local" }, { name = "CLOUD", source = "remote" }, "UNSET"]',
        'cwd = "/work"',
        'startup_timeout_sec = 20',
        'enabled_tools = ["search"]',
        '[mcp_servers.github.tools.search]',
        'approval_mode = "approve"',
        '[mcp_servers.linear]',
        'url = "https://mcp.linear.app/mcp"',
        'http_headers = { "X-Team" = "core" }',
        'env_http_headers = { "X-Key" = "LINEAR_KEY", "X-Gone" = "GONE" }',
        'bearer_token_env_var = "LINEAR_TOKEN"',
        'scopes = ["read"]',
        'required = true',
        '[mcp_servers.old]',
        'command = "old-server"',
        'enabled = false',
        '',
      ].join('\n')
    )

    const result = await importMcpServers('codex', {
      home,
      env: {
        GITHUB_TOKEN: 'ghp_1',
        ORG: 'acme',
        CLOUD: 'nope',
        LINEAR_KEY: 'lin_1',
        LINEAR_TOKEN: 'tok_1',
      },
    })

    expect(result).toEqual({
      file,
      servers: [
        {
          name: 'github',
          transport: {
            type: 'stdio',
            command: 'npx',
            args: ['-y', `\${PACKAGE}`],
            env: {MODE: 'ro', GITHUB_TOKEN: 'ghp_1', ORG: 'acme'},
          },
        },
        {
          name: 'linear',
          transport: {
            type: 'http',
            url: 'https://mcp.linear.app/mcp',
            headers: {
              'X-Team': 'core',
              'X-Key': 'lin_1',
              Authorization: 'Bearer tok_1',
            },
          },
        },
      ],
      dropped: [
        {server: 'github', what: 'The folder it starts in (cwd)'},
        {server: 'github', what: 'Its time limit (startup_timeout_sec)'},
        {server: 'github', what: 'Its list of tools to use (enabled_tools)'},
        {server: 'github', what: 'Its settings for each tool (tools)'},
        {
          server: 'github',
          what: 'The value of CLOUD, which comes from another computer',
        },
        {
          server: 'github',
          what: 'The value of UNSET, which your login shell doesn’t set',
        },
        {server: 'linear', what: 'Its sign-in settings (scopes)'},
        {
          server: 'linear',
          what: 'Stopping Codex when it can’t start (required)',
        },
        {
          server: 'linear',
          what: 'The value of GONE, which your login shell doesn’t set',
        },
        {server: 'old', what: 'The whole server: it’s turned off in Codex'},
      ],
    })
  })

  it('reads the file in the folder CODEX_HOME names, and finds nothing when there is no file', async () => {
    const folder = path.join(home, 'codex-home')

    const file = write(
      path.join(folder, 'config.toml'),
      '[mcp_servers.docs]\ncommand = "docs-server"\n'
    )

    expect(
      await importMcpServers('codex', {home, env: {CODEX_HOME: folder}})
    ).toMatchObject({file, servers: [{name: 'docs'}], dropped: []})
    expect(await importMcpServers('codex', {home, env: {}})).toEqual({
      servers: [],
      dropped: [],
      file: null,
    })
  })
})

it.each([
  ['claude-code', '.claude.json', '{"mcpServers": {', 'Claude Code'],
  ['codex', '.codex/config.toml', '[mcp_servers.docs\n', 'Codex'],
  ['claude-code', '.claude.json', '{"mcpServers": []}', 'Claude Code'],
] as const)(
  'refuses a %s file it can’t read, naming it in plain words',
  async (from, name, text, vendor) => {
    const file = write(path.join(home, name), text)

    await expect(importMcpServers(from, {home, env: {}})).rejects.toThrow(
      `Your ${vendor} settings in ${file} can’t be read: the file isn’t in the form ${vendor} writes.`
    )
  }
)
