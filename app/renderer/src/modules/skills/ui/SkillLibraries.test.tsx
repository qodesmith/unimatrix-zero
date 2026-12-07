import {ConnectionsProvider} from '#modules/connections/main'
import {McpServersProvider} from '#modules/mcp-servers/main'
import {expect, it} from 'vitest'
import {render} from 'vitest-browser-react'
import {page} from 'vitest/browser'

import {fakeMain, folderEntry, pluginEntry} from '../fake-main'
import {SkillLibraries} from './SkillLibraries'
import {SkillsProvider} from './SkillsProvider'
import {TreeSkillsAndPlugins} from './TreeSkillsAndPlugins'

const rescanned = {
  folders: [folderEntry({folder: '/Users/sam/found-later'})],
  plugins: [pluginEntry({name: 'Found later'})],
}

async function renderWithin(children: React.ReactNode) {
  const main = fakeMain({rescanned})
  globalThis.window.uz = main

  await render(
    <ConnectionsProvider>
      <McpServersProvider>
        <SkillsProvider>{children}</SkillsProvider>
      </McpServersProvider>
    </ConnectionsProvider>
  )

  return main
}

it('reads the libraries again once when Settings shows them, and lists what the rescan found', async () => {
  const main = await renderWithin(<SkillLibraries openTreeId={null} />)

  await expect
    .element(page.getByRole('region', {name: '/Users/sam/found-later'}))
    .toBeVisible()
  await expect
    .element(page.getByRole('region', {name: 'Found later'}))
    .toBeVisible()
  expect(main.sent).toEqual([{type: 'skills.rescan'}])
})

it('reads the libraries again once when the Tree panel shows them, and lists what the rescan found', async () => {
  const main = await renderWithin(
    <TreeSkillsAndPlugins
      treeId={crypto.randomUUID()}
      folderSkills={[]}
      pluginSkills={[]}
      mcpServerIds={[]}
      wholePluginIds={[]}
    />
  )

  await expect
    .element(page.getByRole('group', {name: 'Found later', exact: true}))
    .toBeVisible()
  await expect
    .element(
      page
        .getByRole('group', {name: 'Skills'})
        .getByRole('switch', {name: 'pdf'})
    )
    .toBeVisible()
  expect(main.sent).toEqual([{type: 'skills.rescan'}])
})
