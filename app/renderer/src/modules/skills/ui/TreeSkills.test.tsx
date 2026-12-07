import {expect, it} from 'vitest'
import {render} from 'vitest-browser-react'
import {page} from 'vitest/browser'

import {fakeMain, folderEntry, skill} from '../fake-main'
import {SkillsProvider} from './SkillsProvider'
import {TreeSkills} from './TreeSkills'

const treeId = crypto.randomUUID()

async function renderGroup(
  saved: Parameters<typeof fakeMain>[0],
  skillNames: string[] = []
) {
  const main = fakeMain(saved)
  globalThis.window.uz = main

  await render(
    <SkillsProvider>
      <TreeSkills treeId={treeId} skillNames={skillNames} />
    </SkillsProvider>
  )

  return main
}

function group() {
  return page.getByRole('group', {name: 'Skills'})
}

it('has one switch per Skill name, described by the first folder that has it, on where the Tree holds the name, and a flip sends that one Skill', async () => {
  const main = await renderGroup(
    {
      folders: [
        folderEntry({
          skills: [skill('pdf', {description: 'Reads and fills in PDFs.'})],
        }),
        folderEntry({
          folder: '/Users/sam/.claude/skills',
          skills: [
            skill('pdf', {description: 'Another PDF Skill.'}),
            skill('slides'),
          ],
        }),
      ],
    },
    ['pdf']
  )

  const pdf = group().getByRole('switch', {name: 'pdf'})

  await expect.element(pdf).toBeChecked()
  await expect
    .element(group().getByText('Reads and fills in PDFs.'))
    .toBeVisible()
  expect(group().getByText('Another PDF Skill.').query()).toBeNull()
  expect(group().getByRole('switch').all()).toHaveLength(2)

  const slides = group().getByRole('switch', {name: 'slides'})

  await expect.element(slides).not.toBeChecked()

  await slides.click()

  await expect
    .poll(() => main.sent)
    .toEqual([{type: 'tree.set-skill', treeId, name: 'slides', on: true}])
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
