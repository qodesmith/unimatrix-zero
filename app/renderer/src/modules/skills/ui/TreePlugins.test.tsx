import type {FolderSkillRef, PluginSkillRef} from '@uz/contract/skills'

import {ConnectionsProvider} from '#modules/connections/main'
import {McpServersProvider} from '#modules/mcp-servers/main'
import {Toaster} from '#shadcn/ui/sonner'
import {toast} from 'sonner'
import {afterEach, expect, it} from 'vitest'
import {render} from 'vitest-browser-react'
import {page} from 'vitest/browser'

import {
  fakeMain,
  folderEntry,
  localServer,
  pluginEntry,
  skill,
  webServer,
} from '../fake-main'
import {SkillsProvider} from './SkillsProvider'
import {TreePlugins} from './TreePlugins'

const treeId = crypto.randomUUID()

afterEach(() => {
  toast.dismiss()
})

interface Switched {
  folderSkills?: FolderSkillRef[]
  pluginSkills?: PluginSkillRef[]
  mcpServerIds?: string[]
}

async function renderGroup(
  saved: Parameters<typeof fakeMain>[0],
  {folderSkills = [], pluginSkills = [], mcpServerIds = []}: Switched = {}
) {
  const main = fakeMain(saved)
  globalThis.window.uz = main

  await render(
    <ConnectionsProvider>
      <McpServersProvider>
        <SkillsProvider>
          <TreePlugins
            treeId={treeId}
            folderSkills={folderSkills}
            pluginSkills={pluginSkills}
            mcpServerIds={mcpServerIds}
          />
          <Toaster />
        </SkillsProvider>
      </McpServersProvider>
    </ConnectionsProvider>
  )

  return main
}

function plugin(name: string) {
  return page
    .getByRole('group', {name: 'Plugins'})
    .getByRole('group', {name, exact: true})
}

const writer = pluginEntry({
  skills: [skill('draft'), skill('edit')],
  mcpServers: [localServer()],
})

const reader = pluginEntry({
  name: 'Reader',
  skills: [skill('summarize')],
  mcpServers: [webServer({id: 'reader-calendar'})],
})

it('checks a Plugin’s switch only while every Skill and server of it is on in the Tree, and a flip sends the whole Plugin', async () => {
  const main = await renderGroup(
    {plugins: [writer, reader]},
    {
      pluginSkills: [
        {pluginId: writer.id, name: 'draft'},
        {pluginId: writer.id, name: 'edit'},
        {pluginId: reader.id, name: 'summarize'},
      ],
      mcpServerIds: ['writer-files'],
    }
  )

  const whole = plugin('Writer').getByRole('switch', {name: 'Writer'})
  const partly = plugin('Reader').getByRole('switch', {name: 'Reader'})

  await expect.element(whole).toBeChecked()
  await expect.element(partly).not.toBeChecked()

  await whole.click()
  await partly.click()

  await expect
    .poll(() => main.sentBesidesRescan())
    .toEqual([
      {type: 'tree.set-plugin', treeId, pluginId: writer.id, on: false},
      {type: 'tree.set-plugin', treeId, pluginId: reader.id, on: true},
    ])
})

it('switches each of a Plugin’s Skills and servers on its own', async () => {
  const main = await renderGroup(
    {plugins: [writer]},
    {pluginSkills: [{pluginId: writer.id, name: 'edit'}]}
  )

  const draft = plugin('Writer').getByRole('switch', {name: 'draft'})
  const edit = plugin('Writer').getByRole('switch', {name: 'edit'})
  const files = plugin('Writer').getByRole('switch', {name: 'Files'})

  await expect.element(draft).not.toBeChecked()
  await expect.element(edit).toBeChecked()
  await expect.element(files).not.toBeChecked()
  await expect
    .element(plugin('Writer').getByText('npx -y files-server'))
    .toBeVisible()

  await draft.click()
  await files.click()

  await expect
    .poll(() => main.sentBesidesRescan())
    .toEqual([
      {
        type: 'tree.set-plugin-skill',
        treeId,
        pluginId: writer.id,
        name: 'draft',
        on: true,
      },
      {type: 'tree.set-mcp-server', treeId, serverId: 'writer-files', on: true},
    ])
})

it('shows a Plugin server’s notes, as the MCP server rows do, where the Tree has it on', async () => {
  await renderGroup(
    {
      plugins: [writer],
      status: [
        {
          type: 'MCP_SERVER_STATUS',
          provider: 'chatgpt',
          serverId: 'writer-files',
          status: 'failed',
        },
      ],
    },
    {mcpServerIds: ['writer-files']}
  )

  await expect
    .element(plugin('Writer').getByText('Files couldn’t start on ChatGPT.'))
    .toBeVisible()
})

it('keeps a changed server off, and out of the Plugin’s own switch, until its change is accepted from its badge', async () => {
  const changed = pluginEntry({
    skills: [skill('draft')],
    mcpServers: [
      localServer({
        toReview: true,
        transport: {type: 'stdio', command: 'uvx', args: ['files'], env: {}},
      }),
    ],
  })

  const main = await renderGroup(
    {plugins: [changed]},
    {
      pluginSkills: [{pluginId: changed.id, name: 'draft'}],
      mcpServerIds: [],
    }
  )

  const files = plugin('Writer').getByRole('switch', {name: 'Files'})

  await expect.element(files).not.toBeChecked()
  await expect.element(files).toBeDisabled()
  await expect
    .element(
      plugin('Writer').getByText(
        'It’s new or changed since you added the Plugin, so it stays off until you accept it.'
      )
    )
    .toBeVisible()
  await expect
    .element(plugin('Writer').getByRole('switch', {name: 'Writer'}))
    .toBeChecked()

  await plugin('Writer')
    .getByRole('button', {name: '1 change to review'})
    .click()

  const review = page.getByRole('alertdialog')

  await expect
    .element(review.getByRole('listitem', {name: 'Files'}))
    .toMatchTextContent('Runs the program uvx, given files')

  await review.getByRole('button', {name: 'Accept'}).click()

  await expect.element(files).toBeEnabled()
  await expect.element(files).not.toBeChecked()
  await expect
    .element(plugin('Writer').getByRole('switch', {name: 'Writer'}))
    .not.toBeChecked()
  expect(main.sentBesidesRescan()).toEqual([
    {type: 'plugin.accept-changes', id: changed.id},
  ])
})

it('says which of its Skills main left off when the whole Plugin is switched on, and why', async () => {
  await renderGroup({
    plugins: [writer],
    clashes: [
      {
        name: 'draft',
        on: {type: 'folder', folder: '/Users/sam/skills'},
        off: {
          type: 'plugin',
          name: 'Writer',
          folder: '/Users/sam/plugins/writer',
        },
      },
    ],
  })

  await plugin('Writer').getByRole('switch', {name: 'Writer'}).click()

  await expect
    .element(
      page.getByText(
        'Only one Skill named “draft” can be on in a Tree: the one from /Users/sam/skills is on, and the one from the Plugin “Writer” is off.'
      )
    )
    .toBeVisible()
})

it('checks a Plugin’s switch while a Skill on in the Tree keeps one of its Skills off, so a flip switches it off', async () => {
  const folder = folderEntry({skills: [skill('draft')]})

  const main = await renderGroup(
    {folders: [folder], plugins: [writer]},
    {
      folderSkills: [{folderId: folder.id, name: 'draft'}],
      pluginSkills: [{pluginId: writer.id, name: 'edit'}],
      mcpServerIds: ['writer-files'],
    }
  )

  const whole = plugin('Writer').getByRole('switch', {name: 'Writer'})

  await expect
    .element(plugin('Writer').getByRole('switch', {name: 'draft'}))
    .not.toBeChecked()
  await expect.element(whole).toBeChecked()

  await whole.click()

  await expect
    .poll(() => main.sentBesidesRescan())
    .toEqual([
      {type: 'tree.set-plugin', treeId, pluginId: writer.id, on: false},
    ])
})

it('names each Plugin’s folder in a clash between two Plugins with one name', async () => {
  await renderGroup({
    plugins: [writer],
    clashes: [
      {
        name: 'Writer:draft',
        on: {type: 'plugin', name: 'Writer', folder: '/Users/sam/old/writer'},
        off: {
          type: 'plugin',
          name: 'Writer',
          folder: '/Users/sam/plugins/writer',
        },
      },
    ],
  })

  await plugin('Writer').getByRole('switch', {name: 'Writer'}).click()

  await expect
    .element(
      page.getByText(
        'Only one Skill named “Writer:draft” can be on in a Tree: the one from the Plugin “Writer” at /Users/sam/old/writer is on, and the one from the Plugin “Writer” at /Users/sam/plugins/writer is off.'
      )
    )
    .toBeVisible()
})

function pluginAt(folder: string) {
  return page
    .getByRole('group', {name: 'Plugins'})
    .getByRole('group', {name: `Writer at ${folder}`, exact: true})
}

it('tells two Plugins with one name apart by their folders, and only those', async () => {
  const oldWriter = pluginEntry({folder: '/Users/sam/old/writer'})

  await renderGroup({plugins: [oldWriter, writer, reader]})

  for (const folder of ['/Users/sam/old/writer', '/Users/sam/plugins/writer']) {
    await expect
      .element(pluginAt(folder).getByText(`From ${folder}`, {exact: true}))
      .toBeVisible()
  }

  await expect
    .element(plugin('Reader').getByText(/^From /))
    .not.toBeInTheDocument()
})

it('says why main refused a flip', async () => {
  await renderGroup({plugins: [writer], refuses: ['tree.set-plugin']})

  await plugin('Writer').getByRole('switch', {name: 'Writer'}).click()

  await expect
    .element(page.getByRole('group', {name: 'Plugins'}).getByRole('alert'))
    .toHaveTextContent('The disk is full.')
})

it('points to Settings while there are no Plugins', async () => {
  await renderGroup({})

  await expect
    .element(
      page
        .getByRole('group', {name: 'Plugins'})
        .getByText(
          'No Plugins yet. Add them in Settings → Tools, then turn them on here.'
        )
    )
    .toBeVisible()
})
