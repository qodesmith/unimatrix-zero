import type {Tree} from '@uz/contract/trees'

import {ConnectionsProvider} from '#modules/connections/main'
import {McpServersProvider} from '#modules/mcp-servers/main'
import {SkillsProvider} from '#modules/skills/main'
import {savedTree} from '#modules/test-main/main'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {expect, it} from 'vitest'
import {render} from 'vitest-browser-react'
import {page} from 'vitest/browser'

import {fakeMain} from '../fake-main'
import {expectSwitches, toolSwitches} from '../switches'
import {TreeToolsSection} from './TreeToolsSection'

async function renderSection(tree: Tree, saved: Tree[]) {
  const main = fakeMain({trees: saved})
  globalThis.window.uz = main

  await render(
    <QueryClientProvider client={new QueryClient()}>
      <ConnectionsProvider>
        <McpServersProvider>
          <SkillsProvider>
            <TreeToolsSection
              treeId={tree.id}
              tools={tree.tools}
              mcpServerIds={tree.mcpServerIds}
              folderSkills={tree.folderSkills}
              pluginSkills={tree.pluginSkills}
              ownSkills={tree.ownSkills}
              wholePluginIds={tree.wholePluginIds}
              linked={tree.linkedFolder !== null}
              shownReplyId={null}
            />
          </SkillsProvider>
        </McpServersProvider>
      </ConnectionsProvider>
    </QueryClientProvider>
  )

  return main
}

function section() {
  return page.getByRole('region', {name: 'Tools'})
}

it('shows the Tree’s own Tools and when they apply, and a flip sends that one switch alone', async () => {
  const tree = savedTree({
    tools: {
      webSearch: true,
      subagents: false,
      claudeConnectors: true,
      claudeBuiltInSkills: false,
      chatgptBuiltInSkills: false,
      chatgptRemotePlugins: true,
    },
  })

  const main = await renderSection(tree, [tree])

  await expectSwitches(section(), {
    webSearch: true,
    subagents: false,
    claudeConnectors: true,
    claudeBuiltInSkills: false,
    chatgptBuiltInSkills: false,
    chatgptRemotePlugins: true,
  })
  await expect
    .element(section().getByText('Applies from this Tree’s next Reply.'))
    .toBeVisible()

  await toolSwitches(section()).chatgptBuiltInSkills.click()
  await toolSwitches(section()).subagents.click()

  await expect
    .poll(() => main.sent.filter(({type}) => type !== 'tree.own-skills'))
    .toEqual([
      {type: 'skills.rescan'},
      {
        type: 'tree.set-tools',
        treeId: tree.id,
        changes: {chatgptBuiltInSkills: true},
      },
      {type: 'tree.set-tools', treeId: tree.id, changes: {subagents: true}},
    ])
})

it('says in its Tools that a ChatGPT Thread or Branch started without Subagents never gets them, and how to get them', async () => {
  await renderSection(savedTree(), [])

  await expect
    .element(
      section().getByText(
        "Subagents can use your plan's limits faster. On ChatGPT, a Thread or Branch started while this was off never gets them: start a new Tree with Subagents on to use them."
      )
    )
    .toBeVisible()
})

it('says why main refused a flip, and leaves the switch as it was', async () => {
  await renderSection(savedTree(), [])

  await toolSwitches(section()).webSearch.click()

  await expect.element(section().getByRole('alert')).toHaveTextContent('Gone')
  await expect.element(toolSwitches(section()).webSearch).toBeChecked()
})
