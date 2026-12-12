/// <reference types="@vitest/browser-playwright" />
import type {FakeMain} from '../fake-main'
import type {Command} from '@uz/contract/commands'
import type {Model} from '@uz/contract/providers'
import type {ReactNode} from 'react'

import {expect, it, onTestFinished, vi} from 'vitest'
import {render} from 'vitest-browser-react'
import {page, userEvent} from 'vitest/browser'

import {fakeMain, savedTree} from '../fake-main'
import {App} from './App'

function model(id: string, name: string, isDefault = false): Model {
  return {id, name, isDefault, resolvesTo: null, needsAppUpdate: false}
}

const MODELS = {
  claude: [model('fake', 'Fake', true), model('swift', 'Swift')],
  chatgpt: [],
}

function FullHeight({children}: {children: ReactNode}) {
  return <div style={{height: '100vh'}}>{children}</div>
}

async function renderApp(main: FakeMain) {
  globalThis.window.uz = main

  return render(<App />, {wrapper: FullHeight})
}

function withDraft(fields: Parameters<typeof fakeMain>[0] = {}) {
  return fakeMain({
    trees: [savedTree({title: 'Draft'})],
    models: MODELS,
    ...fields,
  })
}

function dialog() {
  return page.getByRole('dialog', {name: 'Summarize this Tree'})
}

function panel() {
  return page.getByRole('region', {name: 'Summary of “Draft”'})
}

async function openSummarize() {
  await page.getByRole('button', {name: 'Actions for Draft'}).click()
  await page.getByRole('menuitem', {name: 'Summarize this Tree…'}).click()
  await expect.element(dialog()).toBeVisible()
}

function sentOf<T extends Command['type']>(main: FakeMain, type: T) {
  return main.sent.filter(
    (command): command is Extract<Command, {type: T}> => command.type === type
  )
}

function lastStarted(main: FakeMain) {
  const started = sentOf(main, 'summary.start').at(-1)

  if (!started) throw new Error('No Summary started')

  return started.summaryId
}

async function startSummary(main: FakeMain, label = 'Summarize') {
  await openSummarize()
  await dialog().getByRole('button', {name: label, exact: true}).click()
  await expect.element(panel()).toBeVisible()

  return lastStarted(main)
}

function button(name: string) {
  return panel().getByRole('button', {name, exact: true})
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

it('plans a Tree summary on main’s Model, plans again for a picked one, and starts on it', async () => {
  const main = withDraft({
    summaryPlan: {tokens: {fake: 12_000, swift: 380_000}, parts: 4},
  })

  await renderApp(main)
  await openSummarize()

  await expect
    .element(dialog().getByText('Reads ~12.0k tokens, in 4 parts.'))
    .toBeVisible()
  await expect
    .element(
      dialog()
        .getByRole('combobox', {name: 'Model'})
        .getByText('Fake', {exact: true})
    )
    .toBeVisible()

  await dialog().getByRole('combobox', {name: 'Model'}).click()
  await page.getByRole('option', {name: 'Swift'}).click()
  await expect
    .element(dialog().getByText('Reads ~380.0k tokens, in 4 parts.'))
    .toBeVisible()

  await dialog().getByRole('button', {name: 'Summarize'}).click()

  await expect.element(dialog()).not.toBeInTheDocument()
  await expect.element(panel().getByText('Swift', {exact: true})).toBeVisible()
  const treeId = main.trees[0]?.id

  expect(sentOf(main, 'summary.plan')).toEqual([
    {type: 'summary.plan', treeId, target: {kind: 'tree'}, model: null},
    {
      type: 'summary.plan',
      treeId,
      target: {kind: 'tree'},
      model: {provider: 'claude', model: 'swift'},
    },
  ])
  expect(sentOf(main, 'summary.start')).toEqual([
    {
      type: 'summary.start',
      summaryId: expect.any(String),
      treeId,
      target: {kind: 'tree'},
      model: {provider: 'claude', model: 'swift'},
    },
  ])
})

it('shows a plan main refused in its words, with nothing to start', async () => {
  const main = withDraft({
    summaryPlan: {refusal: 'This Tree has no Turns to summarize.'},
  })

  await renderApp(main)
  await openSummarize()

  await expect
    .element(dialog().getByRole('alert'))
    .toHaveTextContent('This Tree has no Turns to summarize.')
  await expect
    .element(dialog().getByRole('button', {name: 'Summarize'}))
    .toBeDisabled()
})

it('shows the parts read past one part, then combining them, with the text streaming in as Markdown', async () => {
  const main = withDraft()
  await renderApp(main)
  const summaryId = await startSummary(main)
  const progress = {type: 'SUMMARY_PROGRESS', summaryId} as const

  main.publish({...progress, read: 0, parts: 1, atOnce: 1, combining: false})
  main.publish({type: 'SUMMARY_TEXT', summaryId, delta: '## Where it landed'})
  await expect
    .element(panel().getByRole('heading', {name: 'Where it landed'}))
    .toBeVisible()
  expect(panel().getByRole('progressbar').query()).toBeNull()

  main.publish({...progress, read: 3, parts: 7, atOnce: 3, combining: false})
  await expect
    .element(panel().getByRole('progressbar', {name: 'Parts read'}))
    .toHaveAttribute('aria-valuenow', String((3 / 7) * 100))
  await expect
    .element(panel().getByText('3 of 7 parts read, 3 at a time'))
    .toBeVisible()

  main.publish({...progress, read: 7, parts: 7, atOnce: 0, combining: true})
  await expect.element(panel().getByText('Combining parts…')).toBeVisible()

  main.publish({type: 'SUMMARY_TEXT', summaryId, delta: '\n\nNear the station'})
  await expect.element(panel().getByText('Near the station')).toBeVisible()
})

it('stops by its button, keeping the text with a note, then copies it and closes without asking', async () => {
  const written = fakeClipboard()
  const main = withDraft()
  await renderApp(main)
  const summaryId = await startSummary(main)
  main.publish({type: 'SUMMARY_TEXT', summaryId, delta: 'Half of it'})

  await button('Stop Esc').click()
  expect(sentOf(main, 'summary.stop')).toEqual([
    {type: 'summary.stop', summaryId},
  ])

  main.publish({type: 'SUMMARY_FINISHED', summaryId, status: 'stopped'})
  await expect
    .element(
      panel().getByText('Stopped. What’s here stays until you close it.')
    )
    .toBeVisible()
  await expect.element(panel().getByText('Half of it')).toBeVisible()
  expect(button('Stop Esc').query()).toBeNull()

  await button('Copy').click()
  await expect.element(button('Copied')).toBeVisible()
  await button('Close').click()

  await expect.element(panel()).not.toBeInTheDocument()
  expect(written).toEqual(['Half of it'])
  expect(sentOf(main, 'summary.close')).toEqual([
    {type: 'summary.close', summaryId},
  ])
})

it('offers only Close on a Summary stopped before any text, closing without asking', async () => {
  const main = withDraft()
  await renderApp(main)
  const summaryId = await startSummary(main)

  main.publish({type: 'SUMMARY_FINISHED', summaryId, status: 'stopped'})
  await expect
    .element(panel().getByText('Stopped before any text.'))
    .toBeVisible()
  expect(panel().getByRole('button').elements()).toHaveLength(1)

  await button('Close').click()
  await expect.element(panel()).not.toBeInTheDocument()
  expect(sentOf(main, 'summary.close')).toEqual([
    {type: 'summary.close', summaryId},
  ])
})

it('asks before closing on text neither copied nor saved: Keep leaves it open, Discard closes it', async () => {
  const main = withDraft()
  await renderApp(main)
  const summaryId = await startSummary(main)

  main.publish({
    type: 'SUMMARY_FINISHED',
    summaryId,
    status: 'complete',
    text: 'All of it',
  })

  await expect.element(button('Copy')).toBeVisible()

  await button('Close').click()
  await expect.element(panel().getByText('Discard this summary?')).toBeVisible()
  await button('Keep').click()
  await expect.element(button('Copy')).toBeVisible()
  expect(sentOf(main, 'summary.close')).toEqual([])

  await button('Close').click()
  await button('Discard').click()

  await expect.element(panel()).not.toBeInTheDocument()
  expect(sentOf(main, 'summary.close')).toEqual([
    {type: 'summary.close', summaryId},
  ])
})

it('saves through main, asking on Close only while the save picker was canceled', async () => {
  const main = withDraft()
  await renderApp(main)
  const summaryId = await startSummary(main)
  main.publish({
    type: 'SUMMARY_FINISHED',
    summaryId,
    status: 'complete',
    text: 'All of it',
  })

  main.summaries.saved = {ok: true, value: {saved: false}}
  await button('Save as Markdown…').click()
  await expect.poll(() => sentOf(main, 'summary.save')).toHaveLength(1)
  await button('Close').click()
  await expect.element(panel().getByText('Discard this summary?')).toBeVisible()
  await button('Keep').click()

  main.summaries.saved = {ok: true, value: {saved: true}}
  await button('Save as Markdown…').click()
  await expect.poll(() => sentOf(main, 'summary.save')).toHaveLength(2)
  await button('Close').click()

  await expect.element(panel()).not.toBeInTheDocument()
  expect(sentOf(main, 'summary.save')).toEqual([
    {type: 'summary.save', summaryId},
    {type: 'summary.save', summaryId},
  ])
})

it('shows a save main refused in its words', async () => {
  const main = withDraft()
  await renderApp(main)
  const summaryId = await startSummary(main)

  main.publish({
    type: 'SUMMARY_FINISHED',
    summaryId,
    status: 'complete',
    text: 'All of it',
  })

  main.summaries.saved = {
    ok: false,
    error: {
      code: 'handler-failed',
      message: 'That folder can’t be written to.',
    },
  }
  await button('Save as Markdown…').click()

  await expect
    .element(panel().getByRole('alert'))
    .toHaveTextContent('That folder can’t be written to.')
})

it('shows a failure in main’s words, and retries under a new id on the same target and Model', async () => {
  const main = withDraft()
  await renderApp(main)
  const summaryId = await startSummary(main)
  main.publish({type: 'SUMMARY_TEXT', summaryId, delta: 'Half of it'})

  main.publish({
    type: 'SUMMARY_FINISHED',
    summaryId,
    status: 'failed',
    message: 'Claude stopped answering. Try again in a minute.',
  })

  await expect
    .element(panel().getByRole('alert'))
    .toHaveTextContent('Claude stopped answering. Try again in a minute.')
  await button('Retry').click()

  await expect.element(button('Stop Esc')).toBeVisible()
  const [first, again] = sentOf(main, 'summary.start')
  expect(again).toEqual({...first, summaryId: expect.any(String)})
  expect(again?.summaryId).not.toBe(summaryId)
  expect(sentOf(main, 'summary.close')).toEqual([
    {type: 'summary.close', summaryId},
  ])

  await button('Close').click()
  await expect.element(panel()).not.toBeInTheDocument()
})

it('shows a start main refused in its words', async () => {
  const main = withDraft()
  main.summaries.startRefusal = 'Connect Claude to summarize.'
  await renderApp(main)
  await startSummary(main)

  await expect
    .element(panel().getByRole('alert'))
    .toHaveTextContent('Connect Claude to summarize.')
  await expect.element(button('Retry')).toBeVisible()
})

it('says starting over a Summary not yet copied or saved discards it, then replaces it, closing the old one in main and ignoring its late text', async () => {
  const main = withDraft()
  await renderApp(main)
  const first = await startSummary(main)
  main.publish({type: 'SUMMARY_TEXT', summaryId: first, delta: 'Old text'})
  await expect.element(panel().getByText('Old text')).toBeVisible()

  await openSummarize()
  await expect
    .element(
      dialog().getByText(
        'The open Summary hasn’t been copied or saved, and will be discarded.'
      )
    )
    .toBeVisible()
  await dialog().getByRole('button', {name: 'Cancel'}).click()
  const second = await startSummary(main, 'Discard and summarize')
  main.publish({type: 'SUMMARY_TEXT', summaryId: first, delta: ' late'})
  main.publish({type: 'SUMMARY_TEXT', summaryId: second, delta: 'New text'})

  await expect.element(panel().getByText('New text')).toBeVisible()
  expect(page.getByRole('region', {name: /^Summary/}).elements()).toHaveLength(
    1
  )
  expect(panel().getByText('Old text').query()).toBeNull()
  expect(sentOf(main, 'summary.close')).toEqual([
    {type: 'summary.close', summaryId: first},
  ])
})

it('stops a running Summary with Esc, and leaves Esc to a dialog open over it', async () => {
  const main = withDraft()
  await renderApp(main)
  const summaryId = await startSummary(main)

  await openSummarize()
  await userEvent.keyboard('{Escape}')
  await expect.element(dialog()).not.toBeInTheDocument()
  expect(sentOf(main, 'summary.stop')).toEqual([])

  await userEvent.keyboard('{Escape}')
  expect(sentOf(main, 'summary.stop')).toEqual([
    {type: 'summary.stop', summaryId},
  ])
})
