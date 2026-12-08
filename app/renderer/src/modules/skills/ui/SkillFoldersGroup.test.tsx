import {Toaster} from '#shadcn/ui/sonner'
import {toast} from 'sonner'
import {afterEach, expect, it} from 'vitest'
import {render} from 'vitest-browser-react'
import {page} from 'vitest/browser'

import {fakeMain, folderEntry, pluginEntry, skill} from '../fake-main'
import {SkillFoldersGroup} from './SkillFoldersGroup'
import {SkillsProvider} from './SkillsProvider'

afterEach(() => {
  toast.dismiss()
})

async function renderGroup(
  saved: Parameters<typeof fakeMain>[0] = {},
  openTreeId: string | null = null
) {
  const main = fakeMain(saved)
  globalThis.window.uz = main

  await render(
    <SkillsProvider>
      <SkillFoldersGroup openTreeId={openTreeId} />
      <Toaster />
    </SkillsProvider>
  )

  return main
}

function group() {
  return page.getByRole('group', {name: 'Skills'})
}

function entry(folder: string) {
  return group().getByRole('region', {name: folder})
}

function toastWith(text: string) {
  return page.getByText(text, {exact: true})
}

const work = folderEntry({
  folder: '/Users/sam/work-skills',
  onInNewTrees: false,
  skills: [skill('zip')],
})

it('lists each folder with the Skills found there under the library’s note, and its switch saves “On in new Trees”', async () => {
  const main = await renderGroup({
    folders: [
      folderEntry({skills: [skill('pdf'), skill('slides')]}),
      work,
      folderEntry({folder: '/Users/sam/empty', skills: []}),
      folderEntry({folder: '/Users/sam/gone', skills: [], missing: true}),
    ],
  })

  await expect
    .element(group())
    .toHaveAccessibleDescription(
      'Editing an entry reaches every Tree that uses it. ‘On in new Trees’ affects only Trees created later.'
    )
  await expect
    .element(entry('/Users/sam/skills').getByText('pdf, slides'))
    .toBeVisible()
  await expect
    .element(
      entry('/Users/sam/empty').getByText('No Skills in this folder yet.')
    )
    .toBeVisible()
  await expect
    .element(
      entry('/Users/sam/gone').getByText(
        'This folder isn’t there anymore, so its Skills are off until it’s back.'
      )
    )
    .toBeVisible()
  await expect
    .element(
      entry('/Users/sam/skills').getByRole('switch', {name: 'On in new Trees'})
    )
    .toBeChecked()

  const workSwitch = entry('/Users/sam/work-skills').getByRole('switch', {
    name: 'On in new Trees',
  })

  await expect.element(workSwitch).not.toBeChecked()

  await workSwitch.click()

  await expect.element(workSwitch).toBeChecked()
  expect(main.sent).toEqual([
    {type: 'skill-folder.set-on-in-new-trees', id: work.id, on: true},
  ])
})

it('adds a picked folder, and its toast turns each of its Skills on in the open Tree', async () => {
  const treeId = crypto.randomUUID()
  const picked = folderEntry({folder: '/Users/sam/new-skills'})
  const main = await renderGroup({picked}, treeId)

  await group().getByRole('button', {name: 'Add folder…'}).click()

  await expect.element(entry('/Users/sam/new-skills')).toBeVisible()
  await expect.element(toastWith('Added “/Users/sam/new-skills”')).toBeVisible()
  await expect
    .element(
      toastWith(
        'Its Skills are on in new Trees, and off in the Trees you already made.'
      )
    )
    .toBeVisible()

  await page.getByRole('button', {name: 'Turn on in this Tree'}).click()

  await expect
    .poll(() => main.sent)
    .toEqual([
      {type: 'skill-folder.add', folder: null},
      {
        type: 'tree.set-skill',
        treeId,
        folderId: picked.id,
        name: 'pdf',
        on: true,
      },
      {
        type: 'tree.set-skill',
        treeId,
        folderId: picked.id,
        name: 'slides',
        on: true,
      },
    ])
})

it('says in its toast which of an added folder’s Skills the library already holds', async () => {
  const picked = folderEntry({
    folder: '/Users/sam/new-skills',
    skills: [skill('PDF'), skill('zip'), skill('draft')],
  })

  await renderGroup({
    folders: [folderEntry()],
    plugins: [pluginEntry()],
    picked,
  })

  await group().getByRole('button', {name: 'Add folder…'}).click()

  await expect
    .element(
      toastWith(
        'Its Skills are on in new Trees, and off in the Trees you already made. PDF is also in /Users/sam/skills. draft is also in the Plugin “Writer”.'
      )
    )
    .toBeVisible()
})

it('marks each Skill another folder or a Plugin also holds, in any case, for as long as it does', async () => {
  const workFolder = folderEntry({
    folder: '/Users/sam/work-skills',
    skills: [skill('PDF')],
  })

  const main = await renderGroup({
    folders: [folderEntry(), workFolder],
    plugins: [
      pluginEntry({skills: [skill('slides')]}),
      pluginEntry({name: 'Kit', skills: [skill('pdf', {namespace: 'Kit'})]}),
    ],
  })

  await expect
    .element(
      entry('/Users/sam/skills').getByText(
        'pdf (also in /Users/sam/work-skills), slides (also in the Plugin “Writer”)'
      )
    )
    .toBeVisible()
  await expect
    .element(
      entry('/Users/sam/work-skills').getByText(
        'PDF (also in /Users/sam/skills)'
      )
    )
    .toBeVisible()

  main.publish({
    type: 'SKILLS_CHANGED',
    skills: {folders: [folderEntry()], plugins: []},
    clashes: [],
    newParts: [],
  })

  await expect
    .element(entry('/Users/sam/skills').getByText('pdf, slides'))
    .toBeVisible()
})

it('says which of a folder’s Skills isn’t used because another in it has the same name', async () => {
  await renderGroup({
    folders: [folderEntry({skills: [skill('zebra', {leftOut: ['b']})]})],
  })

  await expect
    .element(
      entry('/Users/sam/skills').getByText(
        'The Skill in the folder “b” is also named “zebra”, so it isn’t used.'
      )
    )
    .toBeVisible()
})

it('does nothing when the user closes the folder picker', async () => {
  const main = await renderGroup({picked: null}, crypto.randomUUID())

  await group().getByRole('button', {name: 'Add folder…'}).click()

  await expect.poll(() => main.sent).toHaveLength(1)
  await expect.poll(() => page.getByText(/^Added/u).query()).toBeNull()
  expect(group().getByRole('region').query()).toBeNull()
})

it('adds a vendor’s own Skill folder in one click, with no Tree open to offer', async () => {
  const claude = folderEntry({folder: '/Users/sam/.claude/skills'})
  const agents = folderEntry({folder: '/Users/sam/.agents/skills'})

  const main = await renderGroup({vendorFolders: {claude, agents}})

  await group().getByRole('button', {name: 'Add ~/.claude/skills'}).click()
  await expect.element(entry('/Users/sam/.claude/skills')).toBeVisible()
  await group().getByRole('button', {name: 'Add ~/.agents/skills'}).click()
  await expect.element(entry('/Users/sam/.agents/skills')).toBeVisible()

  await expect
    .element(toastWith('Added “/Users/sam/.agents/skills”'))
    .toBeVisible()
  expect(
    page.getByRole('button', {name: 'Turn on in this Tree'}).query()
  ).toBeNull()
  expect(main.sent).toEqual([
    {type: 'skill-folder.add', folder: 'claude'},
    {type: 'skill-folder.add', folder: 'agents'},
  ])
})

it('says why main refused to add a folder', async () => {
  await renderGroup({refuses: ['skill-folder.add']})

  await group().getByRole('button', {name: 'Add ~/.claude/skills'}).click()

  await expect
    .element(group().getByRole('alert'))
    .toHaveTextContent('The disk is full.')
})

it('deletes a folder from the library once confirmed', async () => {
  const main = await renderGroup({folders: [work]})

  await entry('/Users/sam/work-skills')
    .getByRole('button', {name: 'Delete…'})
    .click()

  const confirm = page.getByRole('alertdialog')

  await expect
    .element(confirm)
    .toHaveAccessibleDescription(
      '“/Users/sam/work-skills” leaves the library, and every Tree that uses its Skills turns them off from its next Reply. The folder stays on your computer.'
    )
  await confirm.getByRole('button', {name: 'Delete'}).click()

  await expect.element(entry('/Users/sam/work-skills')).not.toBeInTheDocument()
  expect(main.sent).toEqual([{type: 'skill-folder.delete', id: work.id}])
})
