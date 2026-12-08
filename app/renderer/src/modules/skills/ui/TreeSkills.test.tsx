import type {FolderSkillRef} from '@uz/contract/skills'

import {Toaster} from '#shadcn/ui/sonner'
import {toast} from 'sonner'
import {afterEach, expect, it} from 'vitest'
import {render} from 'vitest-browser-react'
import {page} from 'vitest/browser'

import {fakeMain, folderEntry, pluginEntry, skill} from '../fake-main'
import {SkillsProvider} from './SkillsProvider'
import {TreeSkills} from './TreeSkills'

const treeId = crypto.randomUUID()

afterEach(() => {
  toast.dismiss()
})

async function renderGroup(
  saved: Parameters<typeof fakeMain>[0],
  folderSkills: FolderSkillRef[] = []
) {
  const main = fakeMain(saved)
  globalThis.window.uz = main

  await render(
    <SkillsProvider>
      <TreeSkills treeId={treeId} folderSkills={folderSkills} ownSkills={[]} />
      <Toaster />
    </SkillsProvider>
  )

  return main
}

function group() {
  return page.getByRole('group', {name: 'Skills'})
}

it('has a switch for each Skill in each folder, with its description, on where the Tree holds it, and a flip sends that one Skill', async () => {
  const skills = folderEntry({
    skills: [skill('pdf', {description: 'Reads and fills in PDFs.'})],
  })

  const claude = folderEntry({
    folder: '/Users/sam/.claude/skills',
    skills: [skill('slides')],
  })

  const main = await renderGroup({folders: [skills, claude]}, [
    {folderId: skills.id, name: 'pdf'},
  ])

  const pdf = group().getByRole('switch', {name: 'pdf'})

  await expect.element(pdf).toBeChecked()
  await expect
    .element(group().getByText('Reads and fills in PDFs.'))
    .toBeVisible()
  expect(group().getByRole('switch').all()).toHaveLength(2)

  const slides = group().getByRole('switch', {name: 'slides'})

  await expect.element(slides).not.toBeChecked()

  await slides.click()

  await expect
    .poll(() => main.sentBesidesRescan())
    .toEqual([
      {
        type: 'tree.set-skill',
        treeId,
        folderId: claude.id,
        name: 'slides',
        on: true,
      },
    ])
})

it('lists a Skill found in two folders in each, naming the folder of each, and only the one the Tree holds is on', async () => {
  const first = folderEntry({skills: [skill('pdf')]})

  const second = folderEntry({
    folder: '/Users/sam/work-skills',
    skills: [skill('PDF'), skill('zip')],
  })

  await renderGroup({folders: [first, second]}, [
    {folderId: second.id, name: 'PDF'},
  ])

  await expect
    .element(group().getByRole('switch', {name: 'pdf', exact: true}))
    .not.toBeChecked()
  await expect
    .element(group().getByRole('switch', {name: 'PDF', exact: true}))
    .toBeChecked()
  await expect
    .element(group().getByText('From /Users/sam/skills'))
    .toBeVisible()
  await expect
    .element(group().getByText('From /Users/sam/work-skills'))
    .toBeVisible()
  expect(
    group()
      .getByText(/^From /u)
      .all()
  ).toHaveLength(2)
})

it('says which Skill main switched off for the one switched on, and why', async () => {
  const work = pluginEntry({name: 'Work', skills: [skill('pdf')]})

  await renderGroup({
    folders: [folderEntry()],
    plugins: [work],
    clashes: [
      {
        name: 'pdf',
        on: {type: 'folder', folder: '/Users/sam/skills'},
        off: {type: 'plugin', name: 'Work', folder: '/Users/sam/plugins/work'},
      },
    ],
  })

  await group().getByRole('switch', {name: 'pdf'}).click()

  await expect
    .element(
      page.getByText(
        'Only one Skill named “pdf” can be on in a Tree: the one from /Users/sam/skills is on, and the one from the Plugin “Work” is off.'
      )
    )
    .toBeVisible()
})

it('says which Skill a rescan switched off for one that came to share its name, and why', async () => {
  const main = await renderGroup({folders: [folderEntry()]})

  main.publish({
    type: 'SKILLS_CHANGED',
    skills: {folders: [folderEntry()], plugins: []},
    clashes: [
      {
        name: 'pdf',
        on: {type: 'plugin', name: 'docs', folder: '/Users/sam/plugins/docs'},
        off: {type: 'folder', folder: '/Users/sam/skills'},
      },
    ],
    newParts: [],
  })

  await expect
    .element(
      page.getByText(
        'Only one Skill named “pdf” can be on in a Tree: the one from the Plugin “docs” is on, and the one from /Users/sam/skills is off.'
      )
    )
    .toBeVisible()
})

it('says why main refused a flip', async () => {
  await renderGroup({folders: [folderEntry()], refuses: ['tree.set-skill']})

  await group().getByRole('switch', {name: 'pdf'}).click()

  await expect
    .element(group().getByRole('alert'))
    .toHaveTextContent('The disk is full.')
})

it('points to Settings while the library has no Skills', async () => {
  await renderGroup({folders: [folderEntry({skills: []})]})

  await expect
    .element(
      group().getByText(
        'No Skills yet. Add Skill folders in Settings → Tools, then turn them on here.'
      )
    )
    .toBeVisible()
})
