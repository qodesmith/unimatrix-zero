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
  pluginFound,
  skill,
  webServer,
} from '../fake-main'
import {PluginsGroup} from './PluginsGroup'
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
    <ConnectionsProvider>
      <McpServersProvider>
        <SkillsProvider>
          <PluginsGroup openTreeId={openTreeId} />
          <Toaster />
        </SkillsProvider>
      </McpServersProvider>
    </ConnectionsProvider>
  )

  return main
}

function group() {
  return page.getByRole('group', {name: 'Plugins'})
}

function entry(name: string) {
  return group().getByRole('region', {name})
}

function review() {
  return page.getByRole('alertdialog')
}

function toastWith(text: string) {
  return page.getByText(text, {exact: true})
}

it('lists each Plugin with its folder, Skills, MCP servers and the parts not used under the library’s note, and its switch saves “On in new Trees”', async () => {
  const writer = pluginEntry({
    onInNewTrees: false,
    skills: [skill('draft'), skill('edit')],
    mcpServers: [localServer(), webServer()],
    unsupported: ['Hooks, which never run', 'Slash commands'],
  })

  const main = await renderGroup({
    plugins: [
      writer,
      pluginEntry({
        name: 'Gone',
        folder: '/Users/sam/gone',
        skills: [],
        missing: true,
      }),
    ],
  })

  await expect
    .element(group())
    .toHaveAccessibleDescription(
      'Editing an entry reaches every Tree that uses it. ‘On in new Trees’ affects only Trees created later.'
    )
  await expect
    .element(entry('Writer').getByText('/Users/sam/plugins/writer'))
    .toBeVisible()
  await expect
    .element(entry('Writer').getByText('Skills: draft, edit'))
    .toBeVisible()
  await expect
    .element(
      entry('Writer')
        .getByRole('listitem', {name: 'Files'})
        .getByText('npx -y files-server')
    )
    .toBeVisible()
  await expect
    .element(
      entry('Writer')
        .getByRole('listitem', {name: 'Calendar'})
        .getByText('https://example.com/mcp')
    )
    .toBeVisible()
  await expect
    .element(
      entry('Writer').getByText(
        'Not used: Hooks, which never run; Slash commands'
      )
    )
    .toBeVisible()
  await expect
    .element(
      entry('Gone').getByText(
        'This folder isn’t there anymore, so the Plugin is off until it’s back.'
      )
    )
    .toBeVisible()
  expect(
    entry('Writer')
      .getByText(/isn’t there anymore/u)
      .query()
  ).toBeNull()

  const onInNewTrees = entry('Writer').getByRole('switch', {
    name: 'On in new Trees',
  })

  await onInNewTrees.click()

  await expect.element(onInNewTrees).toBeChecked()
  expect(main.sent).toEqual([
    {type: 'plugin.set-on-in-new-trees', id: writer.id, on: true},
  ])
})

it('adds a Plugin with no local server at once, and its toast turns it on in the open Tree', async () => {
  const treeId = crypto.randomUUID()

  const main = await renderGroup(
    {found: pluginFound({mcpServers: [webServer()]})},
    treeId
  )

  await group().getByRole('button', {name: 'Add Plugin…'}).click()

  await expect.element(entry('Writer')).toBeVisible()
  expect(review().query()).toBeNull()
  await expect.element(toastWith('Added “Writer”')).toBeVisible()

  await page.getByRole('button', {name: 'Turn on in this Tree'}).click()

  await expect
    .poll(() => main.sent)
    .toEqual([
      {type: 'plugin.read'},
      {type: 'plugin.add', folder: '/Users/sam/plugins/writer'},
      {
        type: 'tree.set-plugin',
        treeId,
        pluginId: main.plugins[0]?.id,
        on: true,
      },
    ])
})

it('says in its toast which of an added Plugin’s Skills the library already holds', async () => {
  await renderGroup({
    folders: [folderEntry()],
    found: pluginFound({skills: [skill('pdf'), skill('draft')]}),
  })

  await group().getByRole('button', {name: 'Add Plugin…'}).click()

  await expect
    .element(
      toastWith(
        'It’s on in new Trees, and off in the Trees you already made. pdf is also in /Users/sam/skills.'
      )
    )
    .toBeVisible()
})

it('marks each Skill a folder or another Plugin also holds, by the name Claude knows it by', async () => {
  await renderGroup({
    folders: [folderEntry()],
    plugins: [
      pluginEntry({skills: [skill('pdf'), skill('edit')]}),
      pluginEntry({name: 'Kit', namespaced: true, skills: [skill('pdf')]}),
      pluginEntry({
        name: 'Review Kit',
        folder: '/Users/sam/plugins/review',
        namespaced: true,
        skills: [skill('lint')],
      }),
      pluginEntry({
        name: 'review-kit',
        namespaced: true,
        skills: [skill('LINT')],
      }),
    ],
  })

  await expect
    .element(
      entry('Writer').getByText('Skills: pdf (also in /Users/sam/skills), edit')
    )
    .toBeVisible()
  await expect.element(entry('Kit').getByText('Skills: pdf')).toBeVisible()
  await expect
    .element(
      entry('review-kit').getByText(
        'Skills: LINT (also in the Plugin “Review Kit”)'
      )
    )
    .toBeVisible()
})

it('says which of a Plugin’s Skills aren’t used because another in it has the same name', async () => {
  await renderGroup({
    plugins: [
      pluginEntry({
        skills: [
          skill('zebra', {leftOut: ['skills/b', 'extra/zebra']}),
          skill('edit'),
        ],
      }),
    ],
  })

  await expect
    .element(
      entry('Writer').getByText(
        'The Skills in the folders “skills/b” and “extra/zebra” are also named “zebra”, so they aren’t used.'
      )
    )
    .toBeVisible()
})

it('names the folder of each other Plugin with a name the Plugin shares, in its toast and its marks', async () => {
  const old = pluginEntry({
    folder: '/Users/sam/old/writer',
    namespaced: true,
    skills: [skill('draft')],
  })

  await renderGroup({
    plugins: [old],
    found: pluginFound({
      namespaced: true,
      skills: [skill('draft'), skill('edit')],
    }),
  })

  await group().getByRole('button', {name: 'Add Plugin…'}).click()

  await expect
    .element(
      toastWith(
        'It’s on in new Trees, and off in the Trees you already made. draft is also in the Plugin “Writer” at /Users/sam/old/writer.'
      )
    )
    .toBeVisible()
  await expect
    .element(
      group().getByText(
        'Skills: draft (also in the Plugin “Writer” at /Users/sam/old/writer), edit'
      )
    )
    .toBeVisible()
})

it('does nothing when the user closes the folder picker', async () => {
  const main = await renderGroup({found: null})

  await group().getByRole('button', {name: 'Add Plugin…'}).click()

  await expect.poll(() => main.sent).toEqual([{type: 'plugin.read'}])
  expect(review().query()).toBeNull()
  expect(group().getByRole('region').query()).toBeNull()
})

it('reviews a Plugin with a local server first, listing what it runs, its Skills, the parts not used and what was left out: Cancel adds nothing, and Add adds it', async () => {
  const main = await renderGroup({
    found: pluginFound({
      skills: [skill('draft'), skill('edit')],
      mcpServers: [
        {name: 'Files', transport: localServer().transport},
        {name: 'Calendar', transport: webServer().transport},
      ],
      unsupported: ['Hooks, which never run'],
      dropped: ['Files: its working folder'],
    }),
  })

  const add = group().getByRole('button', {name: 'Add Plugin…'})

  await add.click()

  await expect
    .element(review().getByRole('heading'))
    .toHaveTextContent('Add the Plugin “Writer”?')
  await expect
    .element(review().getByRole('listitem', {name: 'Files'}))
    .toMatchTextContent('Runs the program npx, given -y files-server')
  await expect
    .element(review().getByRole('listitem', {name: 'Calendar'}))
    .toMatchTextContent('Connects to https://example.com/mcp')
  await expect.element(review().getByText('Skills: draft, edit')).toBeVisible()
  await expect
    .element(
      review().getByRole('region', {name: 'Not used'}).getByRole('listitem')
    )
    .toHaveTextContent('Hooks, which never run')
  await expect
    .element(
      review().getByRole('region', {name: 'Left out'}).getByRole('listitem')
    )
    .toHaveTextContent('Files: its working folder')

  await review().getByRole('button', {name: 'Cancel'}).click()

  await expect.element(review()).not.toBeInTheDocument()
  expect(main.sent).toEqual([{type: 'plugin.read'}])

  await add.click()
  await review().getByRole('button', {name: 'Add', exact: true}).click()

  await expect.element(review()).not.toBeInTheDocument()
  await expect.element(entry('Writer')).toBeVisible()
  expect(main.sent).toEqual([
    {type: 'plugin.read'},
    {type: 'plugin.read'},
    {type: 'plugin.add', folder: '/Users/sam/plugins/writer'},
  ])
})

it('says why main refused to add a Plugin: on the review screen after one, or under the buttons', async () => {
  await renderGroup({
    found: pluginFound({
      mcpServers: [{name: 'Files', transport: localServer().transport}],
    }),
    refuses: ['plugin.add'],
  })

  await group().getByRole('button', {name: 'Add Plugin…'}).click()
  await review().getByRole('button', {name: 'Add', exact: true}).click()

  await expect
    .element(review().getByRole('alert'))
    .toHaveTextContent('The disk is full.')

  await review().getByRole('button', {name: 'Cancel'}).click()
  await expect.element(review()).not.toBeInTheDocument()
})

it('says under the buttons why main refused a Plugin added with no review', async () => {
  await renderGroup({found: pluginFound(), refuses: ['plugin.add']})

  await group().getByRole('button', {name: 'Add Plugin…'}).click()

  await expect
    .element(group().getByRole('alert'))
    .toHaveTextContent('The disk is full.')
})

it('counts a Plugin’s changed servers in a badge that opens them for review, and Accept clears it', async () => {
  const writer = pluginEntry({
    mcpServers: [
      localServer({
        toReview: true,
        transport: {
          type: 'stdio',
          command: 'uvx',
          args: ['files-server', '--all'],
          env: {},
        },
      }),
      localServer({id: 'writer-notes', name: 'Notes', toReview: true}),
      webServer(),
    ],
  })

  const main = await renderGroup({plugins: [writer]})

  await entry('Writer')
    .getByRole('button', {name: '2 changes to review'})
    .click()

  await expect
    .element(review())
    .toHaveAccessibleDescription(
      'These MCP servers are new or changed since you added the Plugin. Each stays off in every Tree until you accept it. A server that runs on this computer can do anything you can, such as read and change your files.'
    )
  await expect
    .element(review().getByRole('listitem', {name: 'Files'}))
    .toMatchTextContent('Runs the program uvx, given files-server --all')
  await expect
    .element(review().getByRole('listitem', {name: 'Notes'}))
    .toBeVisible()
  expect(review().getByRole('listitem', {name: 'Calendar'}).query()).toBeNull()

  await review().getByRole('button', {name: 'Accept'}).click()

  await expect.element(review()).not.toBeInTheDocument()
  await expect
    .element(entry('Writer').getByRole('button', {name: /to review/u}))
    .not.toBeInTheDocument()
  expect(main.sent).toEqual([{type: 'plugin.accept-changes', id: writer.id}])
})

it('names a single change to review in the singular', async () => {
  await renderGroup({
    plugins: [pluginEntry({mcpServers: [localServer({toReview: true})]})],
  })

  await expect
    .element(entry('Writer').getByRole('button', {name: '1 change to review'}))
    .toBeVisible()
})

it('deletes a Plugin from the library once confirmed', async () => {
  const writer = pluginEntry()
  const main = await renderGroup({plugins: [writer]})

  await entry('Writer').getByRole('button', {name: 'Delete…'}).click()

  await expect
    .element(review())
    .toHaveAccessibleDescription(
      '“Writer” leaves the library, and every Tree that uses it turns its Skills and MCP servers off from its next Reply. The folder stays on your computer.'
    )
  await review().getByRole('button', {name: 'Delete'}).click()

  await expect.element(entry('Writer')).not.toBeInTheDocument()
  expect(main.sent).toEqual([{type: 'plugin.delete', id: writer.id}])
})
