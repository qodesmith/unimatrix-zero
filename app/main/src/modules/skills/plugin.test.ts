import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {beforeEach, describe, expect, it} from 'vitest'

import {pluginFound} from './plugin'

let folder: string

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-plugin-'))
})

function write(relative: string, text: string) {
  const file = path.join(folder, relative)
  fs.mkdirSync(path.dirname(file), {recursive: true})
  fs.writeFileSync(file, text)
}

type Json = string | number | boolean | null | Json[] | {[key: string]: Json}

function json(relative: string, value: Json) {
  write(relative, JSON.stringify(value))
}

function skill(relative: string, name: string) {
  write(path.join(relative, 'SKILL.md'), `---\nname: ${name}\n---\n${name}.`)
}

function stdio(command: string, args: string[] = []) {
  return {type: 'stdio', command, args, env: {}}
}

describe('reading a Plugin', () => {
  it('takes its name from the manifest, which names its Skills, its Skills from skills/, its servers from a wrapped .mcp.json, and lists what never runs', () => {
    json('.claude-plugin/plugin.json', {name: 'Review Kit'})
    skill('skills/lint', 'lint')
    skill('skills/review', 'review')
    json('.mcp.json', {
      mcpServers: {
        github: {command: 'npx', args: ['-y', 'gh-mcp']},
        docs: {type: 'streamable-http', url: 'https://docs.test/mcp'},
      },
    })
    json('hooks/hooks.json', {hooks: {}})
    write('commands/ship.md', 'Ship it.')

    expect(pluginFound(folder, {})).toEqual({
      folder,
      name: 'Review Kit',
      skills: [
        {
          name: 'lint',
          description: 'lint.',
          folder: path.join(folder, 'skills/lint'),
          namespace: 'Review Kit',
          leftOut: [],
        },
        {
          name: 'review',
          description: 'review.',
          folder: path.join(folder, 'skills/review'),
          namespace: 'Review Kit',
          leftOut: [],
        },
      ],
      mcpServers: [
        {name: 'github', transport: stdio('npx', ['-y', 'gh-mcp'])},
        {
          name: 'docs',
          transport: {type: 'http', url: 'https://docs.test/mcp', headers: {}},
        },
      ],
      unsupported: ['Hooks, which never run', 'Commands'],
      dropped: [],
    })
  })

  it('with no manifest, is named after its folder but not its Skills, is one Skill when SKILL.md sits at its root, and reads a bare .mcp.json', () => {
    skill('.', 'solo')
    json('.mcp.json', {local: {command: 'local-server'}})

    expect(pluginFound(folder, {})).toMatchObject({
      name: path.basename(folder),
      skills: [{name: 'solo', folder, namespace: null}],
      mcpServers: [{name: 'local', transport: stdio('local-server')}],
      unsupported: [],
    })
  })

  it('reads the Codex manifest before Claude’s, and the Skill folders its skills key names after skills/, one Skill per name in any case', () => {
    json('.codex-plugin/plugin.json', {name: 'Codex Kit', skills: './extra'})
    json('.claude-plugin/plugin.json', {name: 'Claude Kit', skills: ['./one']})
    skill('extra/a', 'a')
    skill('extra/b', 'b')
    skill('skills/upper-a', 'A')
    skill('one', 'one')

    expect(pluginFound(folder, {})).toMatchObject({
      name: 'Codex Kit',
      skills: [{name: 'A'}, {name: 'b'}],
    })

    fs.rmSync(path.join(folder, '.codex-plugin'), {recursive: true})
    skill('.', 'root')

    expect(pluginFound(folder, {}).skills.map(({name}) => name)).toEqual([
      'A',
      'one',
    ])
  })

  it('names, from its own folder, the Skills it leaves out for a name it already holds', () => {
    json('.claude-plugin/plugin.json', {name: 'Zoo', skills: './extra'})
    skill('skills/a', 'zebra')
    skill('skills/b', 'zebra')
    skill('extra/zebra', 'Zebra')

    expect(pluginFound(folder, {}).skills).toEqual([
      {
        name: 'zebra',
        description: 'zebra.',
        folder: path.join(folder, 'skills/a'),
        namespace: 'Zoo',
        leftOut: [path.join('skills', 'b'), path.join('extra', 'zebra')],
      },
    ])
  })

  it('takes servers from the manifest’s file, inline map and list, a later name replacing an earlier, with the Plugin’s folder and the login shell’s values filled in', () => {
    json('.mcp.json', {mcpServers: {github: {command: 'old-gh'}}})
    json('servers/more.json', {
      mcpServers: {
        github: {command: `\${CLAUDE_PLUGIN_ROOT}/bin/gh`},
        search: {
          type: 'sse',
          url: `https://\${HOST}/sse`,
          headers: {Authorization: `Bearer \${TOKEN:-none}`},
        },
      },
    })
    json('.claude-plugin/plugin.json', {
      mcpServers: [
        './servers/more.json',
        {notes: {command: 'node', args: [`\${PLUGIN_ROOT}/notes.js`]}},
      ],
    })

    expect(pluginFound(folder, {HOST: 'search.test'}).mcpServers).toEqual([
      {name: 'github', transport: stdio(`${folder}/bin/gh`)},
      {
        name: 'search',
        transport: {
          type: 'sse',
          url: 'https://search.test/sse',
          headers: {Authorization: 'Bearer none'},
        },
      },
      {
        name: 'notes',
        transport: stdio('node', [`${folder}/notes.js`]),
      },
    ])

    json('.claude-plugin/plugin.json', {
      mcpServers: {inline: {command: 'inline-server'}},
    })

    expect(pluginFound(folder, {}).mcpServers.map(({name}) => name)).toEqual([
      'github',
      'inline',
    ])
  })

  it('drops, naming the reason once, what the app can’t hold of its servers', () => {
    json('.mcp.json', {
      live: {type: 'ws', url: 'wss://live.test'},
      data: {command: 'srv', args: [`\${CLAUDE_PLUGIN_DATA}/db`]},
      asks: {command: 'srv', env: {KEY: `\${user_config.api_key}`}},
      helped: {
        type: 'http',
        url: 'https://helped.test',
        headersHelper: './make-headers',
      },
      odd: {command: 42},
      kept: {command: 'kept'},
    })
    json('.claude-plugin/plugin.json', {
      mcpServers: [
        './bundle.mcpb',
        'https://example.test/mcp.json',
        './absent.json',
        './absent-too.json',
      ],
    })

    const found = pluginFound(folder, {})

    expect(found.mcpServers.map(({name}) => name)).toEqual(['helped', 'kept'])
    expect(found.dropped).toEqual([
      'live: The whole server: the app can’t use a WebSocket server (ws)',
      'data: The whole server: it needs a data folder that only Claude Code makes',
      'asks: The whole server: it needs settings you’d enter when installing the Plugin in Claude Code',
      'helped: The program that makes its headers (headersHelper)',
      'odd: The whole server: its settings aren’t ones the app can read',
      'An MCP server packed into one file',
      'Part of its MCP settings, which are on the web',
      'Part of its MCP settings, in a file that can’t be read',
    ])
  })

  it('lists every part the app doesn’t run, from its folders and its manifest', () => {
    skill('skills/a', 'a')
    json('.claude-plugin/plugin.json', {
      hooks: './my-hooks.json',
      commands: ['./cmd'],
      agents: './helpers',
      outputStyles: './styles',
      lspServers: {ts: {command: 'tsserver'}},
    })
    write('monitors/watch.json', '{}')
    write('bin/tool', '#!/bin/sh')

    expect(pluginFound(folder, {}).unsupported).toEqual([
      'Hooks, which never run',
      'Commands',
      'Agents',
      'Output styles',
      'LSP servers',
      'Monitors',
      'Programs in its bin folder',
    ])

    fs.rmSync(path.join(folder, '.claude-plugin'), {recursive: true})
    write('agents/helper.md', 'Help.')
    write('output-styles/terse.md', 'Terse.')
    json('.lsp.json', {})

    expect(pluginFound(folder, {}).unsupported).toEqual([
      'Agents',
      'Output styles',
      'LSP servers',
      'Monitors',
      'Programs in its bin folder',
    ])
  })
})

describe('refusing a folder', () => {
  it('that holds several Plugins, saying to add one Plugin’s own folder', () => {
    json('.claude-plugin/marketplace.json', {plugins: []})
    skill('plugins/one/skills/a', 'a')

    expect(() => pluginFound(folder, {})).toThrow(
      'This folder holds several Plugins. Add the folder of one of them instead.'
    )

    fs.rmSync(path.join(folder, '.claude-plugin'), {recursive: true})
    json('.agents/plugins/marketplace.json', {plugins: []})

    expect(() => pluginFound(folder, {})).toThrow(
      'This folder holds several Plugins.'
    )
  })

  it('with neither Skills nor MCP servers, or that can’t be opened', () => {
    json('.claude-plugin/plugin.json', {name: 'Hooks only', hooks: {}})

    expect(() => pluginFound(folder, {})).toThrow(
      'This folder has no Skills or MCP servers the app can use. Add a different Plugin instead.'
    )
    expect(() => pluginFound(path.join(folder, 'gone'), {})).toThrow(
      'That folder can’t be opened. Check that it’s still on this computer, then add it again.'
    )
  })

  it('whose manifest isn’t JSON', () => {
    write('.claude-plugin/plugin.json', '{name: nope')

    expect(() => pluginFound(folder, {})).toThrow(
      'This Plugin’s settings can’t be read. Get a fresh copy from where you found it, then add it again.'
    )
  })
})
