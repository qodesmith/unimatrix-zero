import type {ExportTarget} from '../use-export'
import type {Bridge} from '@uz/contract/bridge'
import type {Command, CommandOutcome} from '@uz/contract/commands'

import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {useState} from 'react'
import {expect, it, onTestFinished, vi} from 'vitest'
import {render} from 'vitest-browser-react'
import {page} from 'vitest/browser'

import {ExportDialog} from './ExportDialog'

const TREE = '00000000-0000-4000-8000-000000000000'
const REPLY = '00000000-0000-4000-8000-000000000002'

type Save = CommandOutcome<'export.save'>

function fakeMain(saves: Save[] = [], body = '') {
  const sent: Command[] = []

  async function send(
    command: Command
  ): Promise<CommandOutcome<Command['type']>> {
    sent.push(command)

    if (command.type === 'export.save') {
      return saves.shift() ?? {ok: true, value: {saved: true}}
    }

    if (command.type !== 'export.preview') {
      return {ok: false, error: {code: 'not-found', message: 'Gone'}}
    }

    const {format, includeSystemPrompt} = command
    const markdown = `# ${format.kind}${includeSystemPrompt ? ' with System prompt' : ''}\n${body}`

    return {
      ok: true,
      value:
        format.kind === 'per-thread'
          ? {
              folder: 'Lisbon trip',
              files: [
                {name: '01 - Three days.md', markdown},
                {name: '02 - A week.md', markdown},
              ],
            }
          : {folder: null, files: [{name: 'Lisbon trip.md', markdown}]},
    }
  }

  const bridge: Bridge = {
    send: send as Bridge['send'],
    subscribe: () => () => undefined,
    registerDroppedFile: async () => ({
      ok: false,
      error: {code: 'no-path', message: 'No file'},
    }),
  }

  globalThis.window.uz = bridge

  return {
    sent,
    ofType: <T extends Command['type']>(type: T) =>
      sent.filter(
        (command): command is Extract<Command, {type: T}> =>
          command.type === type
      ),
  }
}

function Opened({target}: {target: ExportTarget}) {
  const [open, setOpen] = useState(true)

  return (
    <ExportDialog
      open={open}
      onOpenChange={setOpen}
      treeId={TREE}
      target={target}
    />
  )
}

async function renderDialog(target: ExportTarget) {
  await render(
    <QueryClientProvider client={new QueryClient()}>
      <Opened target={target} />
    </QueryClientProvider>
  )
}

function fakeClipboard() {
  const written: string[] = []

  const writeText = vi
    .spyOn(navigator.clipboard, 'writeText')
    .mockImplementation(async text => {
      written.push(text)
    })

  onTestFinished(() => writeText.mockRestore())

  return written
}

function dialog() {
  return page.getByRole('dialog')
}

function preview() {
  return page.getByRole('region', {name: 'Preview'})
}

it('previews a Tree as one outline file, then as one file per Thread in a folder it saves with no Copy, closing once saved', async () => {
  const main = fakeMain()
  await renderDialog({kind: 'tree', treeName: 'Lisbon trip'})

  await expect
    .element(dialog().getByRole('heading'))
    .toHaveTextContent('Export “Lisbon trip”')
  await expect.element(preview()).toHaveTextContent('Lisbon trip.md# outline')

  await page.getByText('One file per Thread').click()

  await expect
    .element(preview())
    .toHaveTextContent(
      '2 files in a folder named “Lisbon trip”. The first: 01 - Three days.md# per-thread'
    )
  expect(page.getByRole('button', {name: 'Copy'}).query()).toBeNull()

  await page.getByRole('button', {name: 'Save to folder…'}).click()

  await expect.element(dialog()).not.toBeInTheDocument()
  expect(main.ofType('export.save')).toEqual([
    {
      type: 'export.save',
      treeId: TREE,
      format: {kind: 'per-thread'},
      includeSystemPrompt: false,
    },
  ])
})

it('copies a Thread’s Markdown, with the System prompt once it’s ticked', async () => {
  const written = fakeClipboard()
  const main = fakeMain()
  await renderDialog({kind: 'thread', replyId: REPLY})

  await expect
    .element(dialog().getByRole('heading'))
    .toHaveTextContent('Export Thread')
  await expect.element(preview()).toHaveTextContent('Lisbon trip.md# thread')

  await page.getByRole('checkbox', {name: 'Include System prompt'}).click()
  await expect
    .element(preview())
    .toHaveTextContent('Lisbon trip.md# thread with System prompt')
  await page.getByRole('button', {name: 'Copy'}).click()

  await expect.element(page.getByRole('button', {name: 'Copied'})).toBeVisible()
  expect(written).toEqual(['# thread with System prompt\n'])
  expect(main.ofType('export.preview').at(-1)).toEqual({
    type: 'export.preview',
    treeId: TREE,
    format: {kind: 'thread', replyId: REPLY},
    includeSystemPrompt: true,
  })
})

it('previews only the start of a long file, saying so, and copies all of it', async () => {
  const written = fakeClipboard()
  const body = 'A line of the Thread.\n'.repeat(5000)
  fakeMain([], body)
  await renderDialog({kind: 'thread', replyId: REPLY})

  await expect
    .element(
      preview().getByText(
        'This shows only the start of a long file. Copy and Save include all of it.'
      )
    )
    .toBeVisible()
  const drawn = preview().element().querySelector('pre')?.textContent ?? ''
  expect(drawn.length).toBeLessThan(body.length)

  await page.getByRole('button', {name: 'Copy'}).click()

  await expect.poll(() => written).toEqual([`# thread\n${body}`])
})

it('says a folder’s long first file is saved whole', async () => {
  fakeMain([], 'A line of the Thread.\n'.repeat(5000))
  await renderDialog({kind: 'tree', treeName: 'Lisbon trip'})
  await page.getByText('One file per Thread').click()

  await expect
    .element(
      preview().getByText(
        'This shows only the start of a long file. Save to folder includes all of it.'
      )
    )
    .toBeVisible()
})

it('stays open when the user cancels the picker, and shows why a save failed', async () => {
  fakeMain([
    {ok: true, value: {saved: false}},
    {
      ok: false,
      error: {code: 'handler-failed', message: 'The disk is full.'},
    },
  ])
  await renderDialog({kind: 'thread', replyId: REPLY})
  const save = page.getByRole('button', {name: 'Save…'})

  await save.click()
  await expect.element(save).toBeEnabled()
  await expect.element(dialog()).toBeVisible()

  await save.click()

  await expect
    .element(page.getByRole('alert'))
    .toHaveTextContent('The disk is full.')
  await expect.element(dialog()).toBeVisible()
})
