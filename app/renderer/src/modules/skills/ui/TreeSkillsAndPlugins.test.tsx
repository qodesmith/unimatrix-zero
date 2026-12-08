import type {OwnSkill, OwnSkillSwitch} from '@uz/contract/skills'
import type {ComponentProps} from 'react'

import {ConnectionsProvider} from '#modules/connections/main'
import {McpServersProvider} from '#modules/mcp-servers/main'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {expect, it} from 'vitest'
import {render} from 'vitest-browser-react'
import {page} from 'vitest/browser'

import {fakeMain, folderEntry, pluginEntry, skill} from '../fake-main'
import {SkillsProvider} from './SkillsProvider'
import {TreeSkillsAndPlugins} from './TreeSkillsAndPlugins'

const treeId = crypto.randomUUID()

function ownSkill(path: OwnSkill['path'], fields: Partial<OwnSkill> = {}) {
  const name = path.split('/').at(-1) ?? path

  return {
    path,
    name,
    description: `What ${name} does.`,
    folder: `/Users/sam/project/${path}`,
    namespace: null,
    ...fields,
  }
}

function switchOf({path, name, namespace}: OwnSkill, on: boolean) {
  return {path, name, namespace, on} satisfies OwnSkillSwitch
}

type Props = ComponentProps<typeof TreeSkillsAndPlugins>

async function renderPanel(
  saved: Parameters<typeof fakeMain>[0],
  props: Partial<Props> = {}
) {
  const main = fakeMain(saved)
  globalThis.window.uz = main

  await render(
    <QueryClientProvider client={new QueryClient()}>
      <ConnectionsProvider>
        <McpServersProvider>
          <SkillsProvider>
            <TreeSkillsAndPlugins
              treeId={treeId}
              folderSkills={[]}
              pluginSkills={[]}
              ownSkills={[]}
              mcpServerIds={[]}
              wholePluginIds={[]}
              linked={false}
              shownReplyId={null}
              {...props}
            />
          </SkillsProvider>
        </McpServersProvider>
      </ConnectionsProvider>
    </QueryClientProvider>
  )

  return main
}

function scans(main: ReturnType<typeof fakeMain>) {
  return main.sent.filter(command => command.type === 'tree.own-skills')
}

it('lists the shown Reply’s own Skills “From this folder” in a linked Tree, by the name the Model knows, with their folder, and a flip sends that Skill’s switch', async () => {
  const replyId = crypto.randomUUID()
  const review = ownSkill('.agents/skills/review', {namespace: 'kit'})

  const main = await renderPanel(
    {ownSkills: [[review]]},
    {linked: true, shownReplyId: replyId, ownSkills: [switchOf(review, true)]}
  )

  const group = page.getByRole('group', {name: 'From this folder'})
  const reviewSwitch = group.getByRole('switch', {name: 'kit:review'})

  await expect.element(reviewSwitch).toBeChecked()
  await expect.element(group.getByText('.agents/skills/review')).toBeVisible()
  expect(scans(main)).toEqual([{type: 'tree.own-skills', treeId, replyId}])

  await reviewSwitch.click()

  await expect
    .poll(() => main.sent.filter(({type}) => type === 'tree.set-own-skill'))
    .toEqual([
      {
        type: 'tree.set-own-skill',
        treeId,
        path: '.agents/skills/review',
        on: false,
      },
    ])
})

it('hides the section while the Tree’s files hold no Skills, and shows “From the Tree’s files” once a Reply that wrote one ends', async () => {
  const main = await renderPanel({
    ownSkills: [[], [ownSkill('.claude/skills/notes')]],
  })

  await expect.poll(() => scans(main)).toHaveLength(1)
  await expect.element(page.getByRole('group', {name: 'Skills'})).toBeVisible()
  await expect
    .element(page.getByRole('group', {name: 'From the Tree’s files'}))
    .not.toBeInTheDocument()

  main.publish({
    type: 'RUN_FINISHED',
    treeId,
    replyId: crypto.randomUUID(),
    status: 'complete',
  })

  await expect
    .element(
      page
        .getByRole('group', {name: 'From the Tree’s files'})
        .getByRole('switch', {name: 'notes'})
    )
    .toBeVisible()
})

it('marks each off Skill whose name a Skill on in the Tree has, saying where that one comes from', async () => {
  const library = folderEntry({skills: [skill('review'), skill('pdf')]})
  const writer = pluginEntry({skills: [skill('draft')]})
  const review = ownSkill('.claude/skills/review')
  const pdf = ownSkill('.agents/skills/pdf')
  const draft = ownSkill('.agents/skills/draft')

  await renderPanel(
    {folders: [library], plugins: [writer], ownSkills: [[review, pdf, draft]]},
    {
      folderSkills: [{folderId: library.id, name: 'review'}],
      ownSkills: [
        switchOf(review, false),
        switchOf(pdf, true),
        switchOf(draft, true),
      ],
    }
  )

  const own = page.getByRole('group', {name: 'From the Tree’s files'})

  await expect
    .element(
      own.getByText(
        'Off: “review” from /Users/sam/skills is on. Turning this one on turns that one off.'
      )
    )
    .toBeVisible()
  await expect
    .element(
      page
        .getByRole('group', {name: 'Skills', exact: true})
        .getByText(
          'Off: “pdf” from .agents/skills/pdf in the Tree’s files is on. Turning this one on turns that one off.'
        )
    )
    .toBeVisible()
  await expect
    .element(
      page
        .getByRole('group', {name: 'Writer', exact: true})
        .getByText(
          'Off: “draft” from .agents/skills/draft in the Tree’s files is on. Turning this one on turns that one off.'
        )
    )
    .toBeVisible()
  expect(own.getByText(/^Off:/u).all()).toHaveLength(1)
})
