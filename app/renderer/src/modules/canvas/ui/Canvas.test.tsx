/// <reference types="@vitest/browser-playwright" />
import type {Rendered} from '#modules/test-renders/main'
import type {Attachment} from '@uz/contract/attachments'
import type {Bridge} from '@uz/contract/bridge'
import type {Command} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'
import type {ProviderId, ProviderStatus, Usage} from '@uz/contract/providers'
import type {Settings} from '@uz/contract/settings'
import type {Tree} from '@uz/contract/trees'
import type {Prompt, Reply} from '@uz/contract/turns'
import type {ComponentProps, ReactNode} from 'react'
import type {Locator} from 'vitest/browser'

import {BandsProvider} from '#modules/bands/main'
import {ConnectionsProvider} from '#modules/connections/main'
import {LayoutProvider} from '#modules/layout/main'
import {McpServersProvider} from '#modules/mcp-servers/main'
import {SandboxNoticeProvider} from '#modules/permissions/main'
import {ReportProblemButton} from '#modules/reports/main'
import {SettingsProvider} from '#modules/settings/main'
import {SummariesProvider, SummaryPanel} from '#modules/summaries/main'
import {CAPABILITIES} from '#modules/test-providers/main'
import {LinkedFolderContext, TreeFilesProvider} from '#modules/tree-files/main'
import {LiveReplies} from '#modules/turns/main'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {attachmentUrl} from '@uz/contract/attachments'
import {DEFAULT_LAYOUT} from '@uz/contract/layout'
import {DEFAULT_SETTINGS} from '@uz/contract/settings'
import {PRESETS} from '@uz/contract/system-prompts'
import {BUILT_IN_THEMES} from '@uz/contract/theme'
import {useLayoutEffect, useState} from 'react'
import {describe, expect, it, onTestFinished, vi} from 'vitest'
import {render} from 'vitest-browser-react'
import {cdp, page, userEvent} from 'vitest/browser'

import {Canvas} from './Canvas'
import {EmptyTree} from './EmptyTree'

const treeId = '01a16096-00ad-7d3b-8205-6b76ddc26ce0'
const SYSTEM_PROMPT_ID = '019ab3c0-5e1f-7000-8000-000000000001'
const createdAt = '2026-10-19T12:00:00.000Z'

let clock = 0

function at(step: number) {
  return new Date(Date.UTC(2026, 9, 19, 12, 0, step)).toISOString()
}

function uuid(n: number) {
  return `01a16096-00ad-7d3b-8205-${String(n).padStart(12, '0')}`
}

interface Saved {
  prompts: Prompt[]
  replies: Reply[]
  settings?: Partial<Settings>
  providers?: ProviderStatus[]
  usage?: Record<ProviderId, Usage | null>
}

function prompt(n: number, parent: number | null, text: string): Prompt {
  return {
    id: uuid(n),
    treeId,
    parentReplyId: parent === null ? null : uuid(parent),
    text,
    attachments: [],
    userEdit: [],
    createdAt: at(++clock),
  }
}

function reply(n: number, promptN: number, text: string): Reply {
  return {
    id: uuid(n),
    treeId,
    promptId: uuid(promptN),
    provider: 'claude',
    model: 'fake',
    status: 'complete',
    content: [{type: 'text', text}],
    contextSize: null,
    contextWindow: null,
    failure: null,
    compacted: false,
    rebuilt: false,
    subagents: [],
    systemPromptId: SYSTEM_PROMPT_ID,
    files: [],
    createdAt: at(++clock),
  }
}

function forkedTree(): Saved {
  clock = 0

  return {
    prompts: [
      prompt(1, null, 'Prompt one'),
      prompt(2, 11, 'Prompt two'),
      prompt(3, 11, 'Prompt three'),
      prompt(4, 12, 'Prompt four'),
      prompt(5, 12, 'Prompt five'),
    ],
    replies: [
      reply(11, 1, 'Reply one'),
      reply(12, 2, 'Reply two'),
      reply(13, 3, 'Reply three'),
      reply(14, 4, 'Reply four'),
      reply(15, 5, 'Reply five'),
    ],
  }
}

const PROVIDERS: ProviderStatus[] = [
  {
    provider: 'claude',
    status: 'ready',
    account: {email: 'sam@example.com', plan: 'Max'},
    capabilities: CAPABILITIES.claude,
    sandbox: null,
    signedOutBy: null,
    program: null,
  },
  {
    provider: 'chatgpt',
    status: 'not-connected',
    account: null,
    capabilities: null,
    sandbox: null,
    signedOutBy: null,
    program: null,
  },
]

function fakeMain(saved: Saved) {
  const prompts = [...saved.prompts]
  const replies = [...saved.replies]

  const attachments = new Map(
    saved.prompts.flatMap(one => one.attachments).map(one => [one.id, one])
  )

  const dropped = new Map<string, File>()

  function keep(file: Extract<Command, {type: 'attachment.add'}>['file']) {
    const from = file.type === 'dropped' ? dropped.get(file.fileId) : undefined

    const attachment: Attachment = {
      id: crypto.randomUUID(),
      name: from?.name ?? 'pasted',
      mediaType: 'text/plain',
      size: from?.size ?? 0,
      shrunkSize: null,
      folderPath: null,
      missing: false,
      extraction: null,
    }

    attachments.set(attachment.id, attachment)

    return attachment
  }

  function attachmentsOf(ids: string[] = []) {
    return ids.flatMap(id => attachments.get(id) ?? [])
  }

  const settings: Settings = {...DEFAULT_SETTINGS, ...saved.settings}
  const sent: Command[] = []
  const listeners = new Set<(event: AppEvent) => void>()
  const stops = {refusal: null as string | null}
  const deletes = {refusal: null as string | null}
  const turnsLoads = {held: null as Promise<void> | null}
  const figures = {held: null as Promise<void> | null}
  const sends = {failure: null as Reply['failure']}

  function cutFrom(promptId: string) {
    const promptIds = [promptId]
    const replyIds: string[] = []

    for (const id of promptIds) {
      for (const answer of replies.filter(one => one.promptId === id)) {
        replyIds.push(answer.id)
        promptIds.push(
          ...prompts.flatMap(one =>
            one.parentReplyId === answer.id ? [one.id] : []
          )
        )
      }
    }

    prompts.splice(
      0,
      Infinity,
      ...prompts.filter(one => !promptIds.includes(one.id))
    )
    replies.splice(
      0,
      Infinity,
      ...replies.filter(one => !replyIds.includes(one.id))
    )

    return {promptIds, replyIds}
  }

  function publish(event: AppEvent) {
    for (const listener of listeners) listener(event)
  }

  function snapshot(): AppEvent {
    return {
      type: 'SNAPSHOT',
      app: {version: '0.0.0'},
      replies: [],
      approvals: [],
      adminAsks: [],
      providers: saved.providers ?? PROVIDERS,
      models: {
        claude: [
          {
            id: 'fake',
            name: 'Fake',
            isDefault: true,
            resolvesTo: null,
            needsAppUpdate: false,
          },
          {
            id: 'swift',
            name: 'Swift',
            isDefault: false,
            resolvesTo: null,
            needsAppUpdate: false,
          },
        ],
        chatgpt: [],
      },
      usage: saved.usage ?? {claude: null, chatgpt: null},
      lastModel: null,
      signIn: null,
      settings: {...settings},
      systemPrompts: {entries: [...PRESETS]},
      mcpServers: {entries: []},
      mcpServerStatus: [],
      missingPrograms: [],
      skills: {folders: [], plugins: []},
      disk: {level: 'ok'},
      crash: null,
      layout: DEFAULT_LAYOUT,
      themes: BUILT_IN_THEMES,
    }
  }

  const bridge: Bridge = {
    // oxlint-disable-next-line complexity -- a fake main: one case per command it answers
    send: (async (command: Command) => {
      sent.push(command)

      if (command.type === 'tree.turns') {
        await turnsLoads.held

        return {ok: true, value: {prompts: [...prompts], replies: [...replies]}}
      }

      if (command.type === 'attachment.add') {
        return {ok: true, value: {attachment: keep(command.file)}}
      }

      if (command.type === 'settings.update') {
        Object.assign(settings, command.changes)
        publish({type: 'SETTINGS_CHANGED', settings: {...settings}})

        return {ok: true, value: {...settings}}
      }

      if (command.type === 'prompt.send') {
        const failedThere = prompts.filter(
          one =>
            one.parentReplyId === command.parentReplyId &&
            replies.some(
              answer => answer.promptId === one.id && answer.status === 'failed'
            )
        )

        const removed = {promptIds: [] as string[], replyIds: [] as string[]}

        for (const one of failedThere) {
          const cut = cutFrom(one.id)
          removed.promptIds.push(...cut.promptIds)
          removed.replyIds.push(...cut.replyIds)
        }

        const sentPrompt: Prompt = {
          id: crypto.randomUUID(),
          treeId,
          parentReplyId: command.parentReplyId,
          text: command.text,
          attachments: attachmentsOf(command.attachmentIds),
          userEdit: [],
          createdAt,
        }

        const started: Reply = {
          ...reply(0, 0, ''),
          id: crypto.randomUUID(),
          promptId: sentPrompt.id,
          status: sends.failure === null ? 'streaming' : 'failed',
          content: [],
          failure: sends.failure,
          createdAt,
        }

        prompts.push(sentPrompt)
        replies.push(started)

        return {ok: true, value: {prompt: sentPrompt, reply: started, removed}}
      }

      if (command.type === 'reports.problems') {
        return {ok: true, value: {problems: []}}
      }

      if (command.type === 'reports.preview') {
        return {ok: true, value: {text: 'A report', reported: null}}
      }

      if (command.type === 'summary.plan') {
        const model = command.model ?? {provider: 'claude', model: 'fake'}

        return {
          ok: true,
          value: {
            model,
            tokens: 30_000,
            parts: 1,
            forksSession: model.model === 'fake',
          },
        }
      }

      if (command.type.startsWith('summary.')) return {ok: true, value: {}}

      if (command.type === 'reply.stop') {
        return stops.refusal === null
          ? {ok: true, value: {}}
          : {ok: false, error: {code: 'handler-failed', message: stops.refusal}}
      }

      if (command.type === 'prompt.delete') {
        if (deletes.refusal !== null) {
          return {
            ok: false,
            error: {code: 'handler-failed', message: deletes.refusal},
          }
        }

        return {ok: true, value: cutFrom(command.promptId)}
      }

      if (command.type === 'storage.figure') {
        await figures.held

        return {ok: true, value: {bytes: 3 * 1024 * 1024}}
      }

      if (command.type === 'trees.delete') {
        return deletes.refusal === null
          ? {ok: true, value: {}}
          : {
              ok: false,
              error: {code: 'handler-failed', message: deletes.refusal},
            }
      }

      if (command.type === 'reply.retry') {
        const where = replies.findIndex(one => one.id === command.replyId)
        const failed = replies[where]

        if (!failed) {
          return {ok: false, error: {code: 'not-found', message: 'Not here'}}
        }

        const again: Reply = {
          ...failed,
          status: 'streaming',
          content: [],
          failure: null,
        }

        replies[where] = again

        return {ok: true, value: {reply: again}}
      }

      return {ok: false, error: {code: 'not-found', message: 'Not here'}}
    }) as Bridge['send'],
    subscribe: listener => {
      listeners.add(listener)
      listener(snapshot())

      return () => listeners.delete(listener)
    },
    registerDroppedFile: async file => {
      const id = crypto.randomUUID()

      dropped.set(id, file)

      return {ok: true, id}
    },
  }

  return {
    ...bridge,
    sent,
    publish,
    snapshot,
    replies,
    stops,
    deletes,
    turnsLoads,
    figures,
    sends,
  }
}

const probe = {render: async () => {}}

/**
 * An update made outside React shares a lane with every other such update, so
 * its commit also commits those queued before it and flushes pending effects.
 */
function RenderProbe() {
  const [rendered, setRendered] = useState<{done: () => void} | null>(null)

  useLayoutEffect(() => rendered?.done(), [rendered])

  useLayoutEffect(() => {
    probe.render = async () =>
      new Promise(resolve => {
        setRendered({done: () => resolve()})
      })
  }, [])

  return null
}

async function reactCaughtUp() {
  await probe.render()
}

function Providers({children}: {children: ReactNode}) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <SettingsProvider>
        <LayoutProvider>
          <SandboxNoticeProvider>
            <ConnectionsProvider>
              <McpServersProvider>
                <LiveReplies>
                  <TreeFilesProvider>
                    <SummariesProvider>
                      <BandsProvider>
                        <RenderProbe />
                        <div style={{height: '100vh'}}>{children}</div>
                        <SummaryPanel />
                      </BandsProvider>
                    </SummariesProvider>
                  </TreeFilesProvider>
                </LiveReplies>
              </McpServersProvider>
            </ConnectionsProvider>
          </SandboxNoticeProvider>
        </LayoutProvider>
      </SettingsProvider>
    </QueryClientProvider>
  )
}

async function renderCanvas(
  saved: Saved,
  linkedFolder: Tree['linkedFolder'] = null,
  beside: ReactNode = null
) {
  const main = fakeMain(saved)
  globalThis.window.uz = main

  const screen = await render(
    <LinkedFolderContext value={linkedFolder}>
      <Canvas treeId={treeId} systemPromptId={SYSTEM_PROMPT_ID} title="Tree" />
      {beside}
    </LinkedFolderContext>,
    {
      wrapper: Providers,
    }
  )

  return {main, screen}
}

function highlightedEdges() {
  return [...document.querySelectorAll('.react-flow__edge.on-thread')]
    .map(drawn => drawn.getAttribute('data-id'))
    .toSorted((a, b) => (a ?? '').localeCompare(b ?? ''))
}

function edge(source: number, target: number) {
  return `${uuid(source)}-${uuid(target)}`
}

function viewport() {
  return (
    document.querySelector('.react-flow__viewport')?.getAttribute('style') ?? ''
  )
}

function zoomOf() {
  const scale = /scale\(([\d.]+)\)/.exec(viewport())?.[1]

  return scale === undefined ? Number.NaN : Number(scale)
}

async function settledViewport() {
  let frames = 0
  let counting = true

  function count() {
    frames++

    if (counting) requestAnimationFrame(count)
  }

  requestAnimationFrame(count)

  let last: string | null = null
  let framesAtLast = 0

  // On a loaded runner, two samples with no frame between can both be mid-glide.
  try {
    await expect
      .poll(
        () => {
          const now = viewport()
          const settled = now === last && frames - framesAtLast >= 2
          last = now
          framesAtLast = frames

          return settled
        },
        {interval: 100}
      )
      .toBe(true)
  } finally {
    counting = false
  }

  return last
}

async function hoverAway() {
  await page.getByRole('group', {name: 'Orientation'}).hover()
}

function canvas() {
  const flow = document.querySelector('.react-flow')

  if (!flow) throw new Error('The canvas is not drawn')

  return page.elementLocator(flow)
}

function nodeOf(turnText: string) {
  const box = canvas()
    .getByText(turnText)
    .element()
    .closest('.react-flow__node')

  if (!box) throw new Error(`${turnText} is not on the canvas`)

  return page.elementLocator(box)
}

function inputUnder(replyText: string) {
  return nodeOf(replyText).getByRole('textbox', {name: 'Prompt'})
}

async function clickInputUnder(replyText: string) {
  await canvas().getByText(replyText).hover()
  await inputUnder(replyText).click()
}

function revealed(replyText: string) {
  return inputUnder(replyText)
    .element()
    .closest('[data-revealed]')
    ?.getAttribute('data-revealed')
}

it('marks only the Reply where the Thread in the folder ends, with the folder’s name', async () => {
  await renderCanvas(forkedTree(), {
    path: '/Users/sam/Documents/notes',
    replyId: uuid(14),
    sync: false,
    syncFailure: null,
  })
  await expect.element(page.getByText('Reply four')).toBeVisible()

  const marks = canvas().getByText('notes', {exact: true})

  await expect.element(marks).toBeVisible()
  expect(marks.elements()).toHaveLength(1)
  expect(nodeOf('Reply four').element().contains(marks.element())).toBe(true)
})

it('shows the Active Thread’s Input, reveals another Reply’s on hover, and keeps one holding a draft', async () => {
  await renderCanvas(forkedTree())
  await expect.element(page.getByText('Reply five')).toBeVisible()
  await hoverAway()

  expect(document.querySelectorAll('textarea')).toHaveLength(5)
  await expect.poll(() => revealed('Reply five')).toBe('true')
  expect(revealed('Reply one')).toBe('false')
  expect(revealed('Reply three')).toBe('false')

  await page.getByText('Reply three').hover()
  await expect.poll(() => revealed('Reply three')).toBe('true')
  await hoverAway()
  await expect.poll(() => revealed('Reply three')).toBe('false')

  await inputUnder('Reply one').fill('A draft')
  await clickInputUnder('Reply five')
  await hoverAway()
  await expect.poll(() => revealed('Reply five')).toBe('true')
  expect(revealed('Reply one')).toBe('true')
  expect(revealed('Reply three')).toBe('false')
})

it('keeps a draft through its Fork folding and unfolding, and through an orientation switch', async () => {
  await renderCanvas(forkedTree())
  await expect.element(page.getByText('Reply five')).toBeVisible()

  await inputUnder('Reply four').fill('Half a thought')
  await hoverAway()

  const pill = nodeOf('Reply two').getByRole('button', {
    name: '2 Branches',
  })

  await pill.click()
  await expect.element(page.getByText('Reply four')).not.toBeInTheDocument()
  await pill.click()
  await expect.element(page.getByText('Reply four')).toBeVisible()
  await expect.element(inputUnder('Reply four')).toHaveValue('Half a thought')
  await expect.poll(() => revealed('Reply four')).toBe('true')

  await page.getByRole('button', {name: 'Horizontal'}).click()
  await expect
    .poll(() => document.querySelectorAll('.react-flow__node-exchange').length)
    .toBe(5)
  await expect.element(inputUnder('Reply four')).toHaveValue('Half a thought')
  await expect.poll(() => revealed('Reply four')).toBe('true')
})

it('highlights the newest Thread, and a hovered Turn’s Thread only while the pointer is on it, even over the focused Input’s', async () => {
  await renderCanvas(forkedTree())
  await expect.element(page.getByText('Reply five')).toBeVisible()
  await hoverAway()

  await expect
    .poll(highlightedEdges)
    .toEqual(
      [
        edge(1, 11),
        edge(11, 2),
        edge(2, 12),
        edge(12, 5),
        edge(5, 15),
      ].toSorted()
    )

  await page.getByText('Prompt four').hover()
  await expect
    .poll(highlightedEdges)
    .toEqual([edge(1, 11), edge(11, 2), edge(2, 12), edge(12, 4)].toSorted())

  await inputUnder('Reply three').fill('A thought')
  await page.getByText('Prompt four').hover()
  await expect
    .poll(highlightedEdges)
    .toEqual([edge(1, 11), edge(11, 2), edge(2, 12), edge(12, 4)].toSorted())

  await hoverAway()
  await expect
    .poll(highlightedEdges)
    .toEqual([edge(1, 11), edge(11, 3), edge(3, 13)].toSorted())
})

function chip() {
  return canvas().getByRole('group', {name: 'Failed Reply'})
}

async function chipDrawn() {
  await expect
    .element(page.getByRole('group', {name: 'Failed Reply'}).first())
    .toBeVisible()
}

function shownOnCanvas(text: string) {
  return canvas()
    .getByText(text, {exact: true})
    .elements()
    .filter(element => element.tagName !== 'TEXTAREA')
}

function chipNode() {
  const box = chip().element().closest('.react-flow__node')

  if (!box) throw new Error('No Failed chip on the canvas')

  return page.elementLocator(box)
}

it('moves the Active Thread to a Reply that fails as it starts, and sends its Prompt back to the Input it came from', async () => {
  const {main} = await renderCanvas(forkedTree())
  await expect.element(page.getByText('Reply three')).toBeVisible()
  main.sends.failure = {code: 'host-unreachable', message: 'No host'}

  await inputUnder('Reply three').fill('A thought')
  await userEvent.keyboard('{Enter}')
  await expect
    .element(chip().getByText('Claude could not be reached'))
    .toBeVisible()
  await hoverAway()

  await expect.element(inputUnder('Reply three')).toHaveValue('A thought')
  await expect.poll(() => revealed('Reply three')).toBe('true')
  expect(chipNode().getByRole('textbox').query()).toBeNull()
  expect(shownOnCanvas('A thought')).toEqual([])

  const chipId = chipNode().element().getAttribute('data-id')

  await expect
    .poll(highlightedEdges)
    .toEqual(
      [
        edge(1, 11),
        edge(11, 3),
        edge(3, 13),
        `${uuid(13)}-${chipId}`,
      ].toSorted()
    )
})

it('leaves the cursor alone when a Reply that failed as it started is retried', async () => {
  const {main} = await renderCanvas(forkedTree())
  await expect.element(page.getByText('Reply three')).toBeVisible()
  main.sends.failure = {code: 'host-unreachable', message: 'No host'}

  await inputUnder('Reply three').fill('A thought')
  await userEvent.keyboard('{Enter}')
  await expect
    .element(chip().getByText('Claude could not be reached'))
    .toBeVisible()

  await chip().getByRole('button', {name: 'Retry'}).click()
  await expect.element(inputUnder('Writing…')).toBeVisible()
  await expect.element(inputUnder('Writing…')).not.toHaveFocus()
})

function rect(turnText: string) {
  return page.getByText(turnText).element().getBoundingClientRect()
}

function linearTree(): Saved {
  clock = 0

  return {
    prompts: [prompt(1, null, 'Prompt one'), prompt(2, 11, 'Prompt two')],
    replies: [reply(11, 1, 'Reply one'), reply(12, 2, 'Reply two')],
  }
}

async function sendInto(replyText: string, text: string) {
  await inputUnder(replyText).fill(text)
  await userEvent.keyboard('{Enter}')
  await expect.element(page.getByText(text)).toBeVisible()
}

it('moves focus and the highlight to the streaming Reply’s Input a Prompt was sent for, hiding the one it was sent from, and keeps hovering alive', async () => {
  await renderCanvas(linearTree())
  await expect.element(page.getByText('Reply two')).toBeVisible()

  await sendInto('Reply two', 'And then?')
  await hoverAway()

  const streaming = nodeOf('Writing…')
  await expect.element(streaming.getByRole('textbox')).toHaveFocus()
  await expect.poll(() => revealed('Writing…')).toBe('true')
  await expect.poll(() => revealed('Reply two')).toBe('false')
  await streaming.getByRole('textbox').fill('And after that?')
  await expect
    .element(streaming.getByRole('button', {name: 'Send'}))
    .toBeDisabled()

  const sentPromptId = page
    .getByText('And then?')
    .element()
    .closest('.react-flow__node')
    ?.getAttribute('data-id')

  if (!sentPromptId) throw new Error('The sent Prompt is not on the canvas')

  await expect
    .poll(highlightedEdges)
    .toEqual(
      expect.arrayContaining([
        edge(1, 11),
        edge(11, 2),
        edge(2, 12),
        `${uuid(12)}-${sentPromptId}`,
      ])
    )
  expect(highlightedEdges()).toHaveLength(5)

  await page.getByText('Prompt two').hover()
  await expect
    .poll(highlightedEdges)
    .toEqual([edge(1, 11), edge(11, 2)].toSorted())
})

function samplePainted() {
  const painted = new Set<string>()
  let sampling = true

  function sample() {
    const drawn = document.querySelector('.react-flow__viewport')

    const shown = [...document.querySelectorAll('.react-flow__node')].some(
      node => getComputedStyle(node).visibility === 'visible'
    )

    if (drawn && shown && getComputedStyle(drawn).opacity !== '0') {
      painted.add(viewport())
    }

    if (sampling) requestAnimationFrame(sample)
  }

  function stop() {
    sampling = false

    return [...painted]
  }

  requestAnimationFrame(sample)
  onTestFinished(() => {
    sampling = false
  })

  return stop
}

it('zooms out just enough to show the whole Tree on its first Fork, and keeps the zoom on every other send', async () => {
  await renderCanvas(linearTree())
  await expect.element(page.getByText('Reply two')).toBeVisible()
  await expect.poll(viewport).not.toContain('translate(0px, 0px)')
  await settledViewport()

  const loaded = zoomOf()
  await page.getByRole('button', {name: 'Zoom in'}).click()
  await expect.poll(zoomOf).toBeGreaterThan(loaded * 1.1)
  const zoomedIn = await settledViewport()
  const zoom = zoomOf()

  await sendInto('Reply two', 'Carry on')
  await expect.poll(viewport).not.toBe(zoomedIn)
  await settledViewport()
  expect(zoomOf()).toBe(zoom)

  await sendInto('Reply one', 'Another way')
  await expect.poll(zoomOf).toBeLessThan(zoom)
  // A glide's zoom dips on the way, so only the zoom it ends at counts.
  await settledViewport()
  expect(zoomOf()).toBeLessThan(zoom)
  const fitted = zoomOf()

  await sendInto('Reply two', 'Yet another')
  await settledViewport()
  expect(zoomOf()).toBe(fitted)
})

it('keeps the controls beside the Tree’s name, off the canvas, with only the minimap drawn on it', async () => {
  await renderCanvas(linearTree())
  await expect.element(page.getByText('Reply two')).toBeVisible()

  const title = page.getByRole('heading', {name: 'Tree'}).element()
  const zoomIn = page.getByRole('button', {name: 'Zoom in'}).element()
  expect(title.closest('header')?.contains(zoomIn)).toBe(true)
  expect(canvas().element().contains(zoomIn)).toBe(false)

  await page.getByRole('button', {name: 'Show the minimap'}).click()
  await expect
    .element(canvas().getByRole('img', {name: 'Minimap'}))
    .toBeVisible()
})

function inputOffCenter(replyText: string) {
  const input = inputUnder(replyText).element().closest('form')

  if (!input) throw new Error(`${replyText} has no Input`)

  return offCenter(input)
}

function offCenter(element: Element) {
  const box = element.getBoundingClientRect()
  const frame = canvas().element().getBoundingClientRect()

  return Math.max(
    Math.abs(box.left + box.width / 2 - (frame.left + frame.width / 2)),
    Math.abs(box.top + box.height / 2 - (frame.top + frame.height / 2))
  )
}

it('zooms to the Active Thread’s Input at the zoom a new Tree starts at, however long its Reply, and puts the cursor in it', async () => {
  const long = ['Reply one', ...Array.from({length: 80}, () => 'More.')]

  await renderCanvas({
    ...linearTree(),
    replies: [reply(11, 1, long.join('\n\n')), reply(12, 2, 'Reply two')],
    settings: {limitTurnHeight: false},
  })
  await expect.element(page.getByText('Reply two')).toBeVisible()
  await settledViewport()

  await clickInputUnder('Reply one')
  await hoverAway()
  await page.getByRole('button', {name: 'Zoom out'}).click()
  await settledViewport()

  await page
    .getByRole('button', {name: 'Zoom to the Active Thread’s Input'})
    .click()
  await settledViewport()

  expect(zoomOf()).toBe(1)
  expect(inputOffCenter('Reply one')).toBeLessThan(2)
  await expect.element(inputUnder('Reply one')).toHaveFocus()
})

it('zooms to a failed Active Reply’s chip at the zoom a new Tree starts at, and leaves the cursor alone once a Retry gives it an Input', async () => {
  await renderCanvas(endingIn('failed', 'Cut off'))
  await expect.element(page.getByText('Connection lost')).toBeVisible()
  await settledViewport()

  await page.getByRole('button', {name: 'Zoom out'}).click()
  await settledViewport()

  await page
    .getByRole('button', {name: 'Zoom to the Active Thread’s Input'})
    .click()
  await settledViewport()

  expect(zoomOf()).toBe(1)
  expect(offCenter(chip().element())).toBeLessThan(2)

  await chip().getByRole('button', {name: 'Retry'}).click()
  await expect.element(inputUnder('Writing…')).toBeVisible()
  await expect.element(inputUnder('Writing…')).not.toHaveFocus()
})

function nodeCount() {
  return document.querySelectorAll('.react-flow__node').length
}

it('folds a Fork’s Branches through its pill and unfolds them again, with the Reply staying put', async () => {
  await renderCanvas(forkedTree())
  await expect.element(page.getByText('Reply five')).toBeVisible()
  await expect.poll(viewport).not.toContain('translate(0px, 0px)')
  await settledViewport()

  const pill = nodeOf('Reply two').getByRole('button', {
    name: '2 Branches',
    exact: true,
  })

  await expect.element(pill).toHaveAttribute('aria-expanded', 'true')
  const before = rect('Reply two')

  await pill.click()
  await expect.element(page.getByText('Prompt four')).not.toBeInTheDocument()
  expect(page.getByText('Reply five').query()).toBeNull()
  expect(nodeCount()).toBe(6)
  await expect.element(pill).toHaveAttribute('aria-expanded', 'false')
  expect(rect('Reply two').left).toBeCloseTo(before.left, 0)
  expect(rect('Reply two').top).toBeCloseTo(before.top, 0)

  await pill.click()
  await expect.element(page.getByText('Prompt four')).toBeVisible()
  expect(nodeCount()).toBe(10)
  await expect.element(pill).toHaveAttribute('aria-expanded', 'true')
  expect(rect('Reply two').left).toBeCloseTo(before.left, 0)
  expect(rect('Reply two').top).toBeCloseTo(before.top, 0)
})

it('tells on a folded Fork’s pill that a Reply in its Branches is streaming, and unfolds the Fork to jump to it', async () => {
  const saved = forkedTree()

  saved.replies = saved.replies.map(one =>
    one.id === uuid(15) ? {...one, status: 'streaming', content: []} : one
  )

  await renderCanvas(saved)
  await expect.element(page.getByText('Prompt five')).toBeVisible()
  await expect.poll(viewport).not.toContain('translate(0px, 0px)')

  const pill = nodeOf('Reply two').getByRole('button', {
    name: '2 Branches',
  })

  await pill.click()
  await expect.element(page.getByText('Prompt five')).not.toBeInTheDocument()
  await expect
    .element(
      nodeOf('Reply two').getByRole('button', {
        name: '2 Branches, 1 streaming',
      })
    )
    .toBeInTheDocument()
  const folded = await settledViewport()

  await page.getByRole('status').getByText('1 streaming').click()
  await expect.element(page.getByText('Prompt five')).toBeVisible()
  await expect.element(pill).toHaveAttribute('aria-expanded', 'true')
  await expect.poll(viewport).not.toBe(folded)
})

it('unfolds a folded Fork when a Prompt is sent into it, showing the new Branch', async () => {
  await renderCanvas(forkedTree())
  await expect.element(page.getByText('Reply five')).toBeVisible()

  await nodeOf('Reply two').getByRole('button', {name: '2 Branches'}).click()
  await expect.element(page.getByText('Prompt four')).not.toBeInTheDocument()

  await sendInto('Reply two', 'A third way')
  await expect.element(page.getByText('Prompt four')).toBeVisible()
  await expect
    .element(nodeOf('Reply two').getByRole('button', {name: '3 Branches'}))
    .toHaveAttribute('aria-expanded', 'true')
})

it('keeps a Fork’s card put on unfolding Branches folded since before an orientation switch', async () => {
  await renderCanvas(forkedTree())
  await expect.element(page.getByText('Reply five')).toBeVisible()
  await expect.poll(viewport).not.toContain('translate(0px, 0px)')

  await nodeOf('Reply two').getByRole('button', {name: '2 Branches'}).click()
  await expect.element(page.getByText('Reply five')).not.toBeInTheDocument()

  await page.getByRole('button', {name: 'Horizontal'}).click()
  await expect
    .poll(() => document.querySelectorAll('.react-flow__node-exchange').length)
    .toBe(3)
  await expect
    .poll(() => document.querySelector('.canvas-switching'))
    .toBeNull()
  await settledViewport()
  const before = rect('Reply two')

  await nodeOf('Reply two').getByRole('button', {name: '2 Branches'}).click()
  await expect.element(page.getByText('Reply five')).toBeVisible()
  await settledViewport()
  expect(rect('Reply two').left).toBeCloseTo(before.left, 0)
  expect(rect('Reply two').top).toBeCloseTo(before.top, 0)
})

it('switches to one card per Exchange, left to right, and writes the Setting', async () => {
  const {main} = await renderCanvas(forkedTree())
  await expect.element(page.getByText('Reply five')).toBeVisible()

  await page.getByRole('button', {name: 'Horizontal'}).click()

  expect(main.sent.at(-1)).toEqual({
    type: 'settings.update',
    changes: {canvasOrientation: 'horizontal'},
  })
  await expect
    .element(page.getByRole('button', {name: 'Horizontal'}))
    .toHaveAttribute('aria-pressed', 'true')
  await expect
    .poll(() => document.querySelectorAll('.react-flow__node-exchange').length)
    .toBe(5)
  expect(document.querySelectorAll('.react-flow__node-reply')).toHaveLength(0)

  await expect
    .poll(() => {
      const one = page.getByText('Prompt one').element().getBoundingClientRect()
      const two = page.getByText('Prompt two').element().getBoundingClientRect()

      const three = page
        .getByText('Prompt three')
        .element()
        .getBoundingClientRect()

      return (
        two.left > one.right && two.left === three.left && two.top < three.top
      )
    })
    .toBe(true)
})

const longText = Array.from({length: 40}, (_, i) => `Line ${i + 1}`).join('\n')

const longReply = longText.replaceAll('\n', '\n\n')

function rootPrompt() {
  return document.querySelector(`[data-turn="${uuid(1)}"]`)
}

function rootPromptHeight() {
  return rootPrompt()?.getBoundingClientRect().height ?? 0
}

it('caps a long Prompt, with Show more letting it out and Show less capping it again', async () => {
  clock = 0
  await renderCanvas({
    prompts: [prompt(1, null, longText)],
    replies: [reply(11, 1, 'Short')],
  })

  const more = page.getByRole('button', {name: 'Show more'})
  await expect.element(more).toBeVisible()
  const capped = rootPromptHeight()

  await more.click()
  await expect
    .element(page.getByRole('button', {name: 'Show less'}))
    .toBeVisible()
  expect(rootPromptHeight()).toBeGreaterThan(capped + 200)

  await page.getByRole('button', {name: 'Show less'}).click()
  await expect
    .element(page.getByRole('button', {name: 'Show more'}))
    .toBeVisible()
  await expect.poll(rootPromptHeight).toBeCloseTo(capped, 0)
})

function wheelOnce(deltaY: number) {
  const pane = document.querySelector('.react-flow__pane')

  if (!pane) throw new Error('The canvas is not drawn')

  pane.dispatchEvent(
    new WheelEvent('wheel', {deltaY, bubbles: true, cancelable: true})
  )
}

async function wheel(deltaY: number) {
  wheelOnce(deltaY)
  await settledViewport()
}

function lineTop(line: string) {
  return canvas()
    .getByText(line, {exact: true})
    .element()
    .getBoundingClientRect().top
}

async function showMoreScrolledTo(line: string) {
  const text = canvas().getByText(line, {exact: true}).element()
  const box = text.closest('.overflow-y-auto')
  const capped = box?.parentElement

  if (!box || !capped) throw new Error(`${line} is not in capped text`)

  box.scrollTop = 150
  const before = lineTop(line)

  await page
    .elementLocator(capped)
    .getByRole('button', {name: 'Show more'})
    .click()
  await expect
    .element(
      page.elementLocator(capped).getByRole('button', {name: 'Show less'})
    )
    .toBeVisible()
  await settledViewport()

  return before
}

it('keeps the text a Reply was scrolled to where it is on screen as Show more lets it out', async () => {
  clock = 0
  await renderCanvas({
    prompts: [prompt(1, null, 'Short')],
    replies: [reply(11, 1, longReply)],
  })

  await expect.poll(viewport).not.toContain('translate(0px, 0px)')
  await settledViewport()

  const before = await showMoreScrolledTo('Line 12')
  expect(lineTop('Line 12')).toBeCloseTo(before, 0)
})

it('keeps a scrolled Fork’s text put as Show more lets it out and its card re-centers over its Branches', async () => {
  const saved = forkedTree()
  const otherText = longReply.replaceAll('Line', 'Other')

  const texts = new Map([
    [uuid(11), longReply],
    [uuid(12), otherText],
    [uuid(13), otherText],
  ])

  saved.replies = saved.replies.map(one => {
    const text = texts.get(one.id)

    return text === undefined ? one : {...one, content: [{type: 'text', text}]}
  })

  await renderCanvas({...saved, settings: {canvasOrientation: 'horizontal'}})
  await expect.poll(viewport).not.toContain('translate(0px, 0px)')
  await settledViewport()

  const before = await showMoreScrolledTo('Line 12')
  expect(lineTop('Line 12')).toBeCloseTo(before, 0)
})

it('keeps the text at the canvas’s top edge where it is as Show less caps a Reply let out past it', async () => {
  clock = 0
  await renderCanvas({
    prompts: [prompt(1, null, 'Short')],
    replies: [reply(11, 1, longReply)],
  })

  await expect.poll(viewport).not.toContain('translate(0px, 0px)')
  await settledViewport()
  await page.getByRole('button', {name: 'Show more'}).click()
  const less = page.getByRole('button', {name: 'Show less'})
  await expect.element(less).toBeVisible()
  await settledViewport()

  await wheel(1600)
  const canvasTop = canvas().element().getBoundingClientRect().top
  const turn = nodeOf('Line 1').element().getBoundingClientRect()
  expect(turn.top).toBeLessThan(canvasTop)

  const read = [...nodeOf('Line 1').element().querySelectorAll('p')].find(
    line => line.getBoundingClientRect().top >= canvasTop
  )

  if (!read) throw new Error('No line is at the canvas’s top edge')

  const before = read.getBoundingClientRect().top

  // Below the window: a pointer click would scroll it into view first.
  less.element().dispatchEvent(new MouseEvent('click', {bubbles: true}))
  await expect
    .element(page.getByRole('button', {name: 'Show more'}))
    .toBeVisible()
  await settledViewport()

  const line = read.getBoundingClientRect()
  expect(line.top).toBeCloseTo(before, 0)

  const capped = read.closest('.overflow-y-auto')?.getBoundingClientRect()
  expect(capped?.top).toBeLessThanOrEqual(line.top)
  expect(capped?.bottom).toBeGreaterThanOrEqual(line.bottom)
})

function wideBoxIn(turnText: string) {
  return [...nodeOf(turnText).element().querySelectorAll('*')].find(
    element =>
      getComputedStyle(element).overflowX === 'auto' &&
      element.scrollWidth > element.clientWidth
  )
}

async function wheelOver(element: Element, deltaX: number, deltaY: number) {
  element.dispatchEvent(
    new WheelEvent('wheel', {deltaX, deltaY, bubbles: true, cancelable: true})
  )

  return settledViewport()
}

it('gives a sideways wheel over a wide table in a Reply to the table, and pans the canvas once the table is at its end or the wheel runs down it', async () => {
  clock = 0
  await renderCanvas({
    prompts: [prompt(1, null, 'Short')],
    replies: [
      reply(
        11,
        1,
        `Wide table\n\n| ${'Wide '.repeat(60)}|\n| --- |\n| ${'cell'.repeat(300)} |`
      ),
    ],
    settings: {limitTurnHeight: false},
  })

  await expect.poll(viewport).not.toContain('translate(0px, 0px)')
  await expect.poll(() => wideBoxIn('Wide table')).toBeDefined()
  const before = await settledViewport()
  const box = wideBoxIn('Wide table')

  if (!box) throw new Error('No wide box was drawn')

  expect(await wheelOver(box, 200, 0)).toBe(before)

  const down = await wheelOver(box, 0, 200)
  expect(down).not.toBe(before)

  box.scrollLeft = box.scrollWidth
  expect(await wheelOver(box, 200, 0)).not.toBe(down)
})

it('lets long Turns take their full height when the Setting is off', async () => {
  clock = 0
  await renderCanvas({
    prompts: [prompt(1, null, longText)],
    replies: [reply(11, 1, 'Short')],
    settings: {limitTurnHeight: false},
  })

  await expect.element(page.getByText('Short')).toBeVisible()
  expect(rootPromptHeight() / zoomOf()).toBeGreaterThan(500)
  await expect
    .element(page.getByRole('button', {name: 'Show more'}))
    .not.toBeInTheDocument()
})

it('shows each Reply’s Context size, its details in a drawer the info button opens and a click on the blurred Reply closes, and the meter toward the Context window', async () => {
  clock = 0

  const first = {
    ...reply(11, 1, 'Reply one'),
    contextSize: 10_000,
    contextWindow: 200_000,
  }

  const second = {
    ...reply(12, 2, 'Reply two'),
    contextSize: 12_300,
    contextWindow: 200_000,
  }

  await renderCanvas({
    prompts: [prompt(1, null, 'Prompt one'), prompt(2, 11, 'Prompt two')],
    replies: [first, second],
  })

  await expect.element(page.getByText('12.3k ctx')).toBeVisible()

  const details = page
    .getByRole('complementary', {
      name: 'Context size details',
      includeHidden: true,
    })
    .nth(1)

  await expect.element(details).not.toBeVisible()
  await page.getByRole('button', {name: 'Context size details'}).nth(1).click()
  await expect.element(details).toBeVisible()
  await expect.element(details).toMatchTextContent(/This Exchange\+2\.3k/)
  await expect.element(details).toMatchTextContent(/Thread up to here12\.3k/)
  await expect.element(details).toMatchTextContent(/Context window200\.0k/)
  await details.getByRole('button', {name: 'Close'}).click()
  await expect.element(details).not.toBeVisible()

  const info = page.getByRole('button', {name: 'Context size details'}).nth(1)

  await info.click()
  await expect.element(details).toBeVisible()
  const replyTwo = page.getByText('Reply two')

  await replyTwo.click({
    force: true,
    position: {x: replyTwo.element().getBoundingClientRect().width - 4, y: 4},
  })
  await expect.element(details).not.toBeVisible()

  const meters = page.getByRole('meter', {
    name: 'Context size toward the Context window',
  })

  await expect.element(meters.nth(1)).toHaveAttribute('aria-valuenow', '12300')
  await expect.element(meters.nth(1)).toHaveAttribute('aria-valuemax', '200000')
})

it('leaves the meter out when the Setting is off', async () => {
  clock = 0

  const only = {
    ...reply(11, 1, 'Reply one'),
    contextSize: 10_000,
    contextWindow: 200_000,
  }

  await renderCanvas({
    prompts: [prompt(1, null, 'Prompt one')],
    replies: [only],
    settings: {contextSizeMeter: false},
  })

  await expect.element(page.getByText('10.0k ctx')).toBeVisible()
  await expect.element(page.getByRole('meter')).not.toBeInTheDocument()
})

function sizedReply(id: number, promptN: number, text: string, size: number) {
  return {
    ...reply(id, promptN, text),
    contextSize: size,
    contextWindow: 200_000,
  }
}

it('closes the Context size drawer in the slideout with Esc and leaves the slideout open', async () => {
  clock = 0

  await renderCanvas({
    prompts: [prompt(1, null, 'Prompt one')],
    replies: [sizedReply(11, 1, 'Reply one', 10_000)],
  })

  await expect.element(page.getByText('Reply one')).toBeVisible()
  await openChatAt('Reply one')
  await expect.element(slideout().getByText('Reply one')).toBeVisible()

  const info = slideout().getByRole('button', {name: 'Context size details'})

  await info.click()
  await expect.element(info).toHaveAttribute('aria-expanded', 'true')
  await userEvent.keyboard('{Escape}')

  await expect.element(info).toHaveAttribute('aria-expanded', 'false')
  expect(slideout().element()).toHaveAttribute('data-open')
})

it('counts the Replies being written and the failed ones, and jumps to them', async () => {
  clock = 0

  const streaming = {
    ...reply(12, 2, ''),
    status: 'streaming' as const,
    content: [],
  }

  const failed = {...reply(13, 3, 'Cut off'), status: 'failed' as const}

  await renderCanvas({
    prompts: [
      prompt(1, null, 'Prompt one'),
      prompt(2, 11, 'Prompt two'),
      prompt(3, 11, 'Prompt three'),
    ],
    replies: [reply(11, 1, 'Reply one'), streaming, failed],
  })

  const status = page.getByRole('status')
  await expect.element(status.getByText('1 streaming')).toBeVisible()
  await expect.element(status.getByText('1 failed')).toBeVisible()
  expect(document.querySelectorAll('textarea')).toHaveLength(2)

  await expect.poll(viewport).not.toContain('translate(0px, 0px)')
  const before = await settledViewport()

  await status.getByText('1 failed').click()
  await expect.poll(viewport).not.toBe(before)
})

function rootInputBox() {
  const form = page
    .getByRole('textbox', {name: 'Prompt'})
    .element()
    .closest('form')

  if (!form) throw new Error('The Input is not drawn')

  return form.getBoundingClientRect()
}

async function expectRootPromptAt(before: DOMRect) {
  await expect.element(canvas().getByText('Hello?')).toBeVisible()
  await expect.element(canvas().getByText('Writing…')).toBeVisible()
  const held = await settledViewport()

  // Centering can land the Input on a half pixel the canvas rounds away.
  const placed = nodeOf('Hello?').element().getBoundingClientRect()
  expect(Math.abs(placed.left - before.left)).toBeLessThanOrEqual(0.5)
  expect(Math.abs(placed.top - before.top)).toBeLessThanOrEqual(0.5)
  expect(Math.abs(placed.width - before.width)).toBeLessThanOrEqual(0.5)

  return held
}

it.each([
  {pane: 'wide', width: 1280},
  {pane: 'narrow', width: 464},
])(
  'puts an empty Tree’s root Prompt where its Input was, as wide, with the canvas holding still, on a $pane pane',
  async ({width}) => {
    await page.viewport(width, 800)
    onTestFinished(async () => page.viewport(1280, 800))
    const {main} = await renderCanvas({prompts: [], replies: []})
    const input = page.getByRole('textbox', {name: 'Prompt'})
    await expect.element(input).toBeVisible()
    const before = rootInputBox()

    const stop = samplePainted()
    await input.fill('Hello?')
    await userEvent.keyboard('{Enter}')
    await expect
      .poll(() => main.sent.filter(command => command.type === 'prompt.send'))
      .toEqual([expect.objectContaining({parentReplyId: null, text: 'Hello?'})])

    const held = await expectRootPromptAt(before)
    expect(stop()).toEqual([held])
  }
)

function holdBackEmptyTreeObserver() {
  const Native = globalThis.ResizeObserver
  let withheld = 0

  class HeldObserver extends Native {
    constructor(callback: ResizeObserverCallback) {
      super((entries, observer) => {
        const fromEmptyTree =
          !document.querySelector('.react-flow') &&
          entries.some(entry => entry.target.querySelector('form'))

        if (fromEmptyTree) withheld++
        else callback(entries, observer)
      })
    }
  }

  globalThis.ResizeObserver = HeldObserver
  onTestFinished(() => {
    globalThis.ResizeObserver = Native
  })

  return () => withheld
}

it.each([
  {pane: 'wide', width: 1280},
  {pane: 'narrow', width: 464},
])(
  'puts an empty Tree’s root Prompt where its Input was when the Prompt is sent before the resize observer first calls back, on a $pane pane',
  async ({width}) => {
    await page.viewport(width, 800)
    onTestFinished(async () => page.viewport(1280, 800))
    const withheld = holdBackEmptyTreeObserver()
    await renderCanvas({prompts: [], replies: []})
    const input = page.getByRole('textbox', {name: 'Prompt'})
    await expect.element(input).toBeVisible()
    await expect.poll(withheld).toBeGreaterThan(0)
    const before = rootInputBox()

    await input.fill('Hello?')
    await userEvent.keyboard('{Enter}')

    await expectRootPromptAt(before)
  }
)

it.each([
  // Wide enough that the Input moves but keeps its size.
  {change: 'the pane narrows', width: 1000, text: ''},
  {change: 'the Input grows', width: 1280, text: 'One\nTwo\nThree\nFour'},
])(
  'reports where an empty Tree’s Input is again once $change',
  async ({width, text}) => {
    onTestFinished(async () => page.viewport(1280, 800))
    globalThis.window.uz = fakeMain({prompts: [], replies: []})
    const onPlaced = vi.fn<ComponentProps<typeof EmptyTree>['onPlaced']>()

    const {container} = await render(
      <div style={{height: 600}}>
        <EmptyTree treeId={treeId} onPlaced={onPlaced} onSent={() => {}} />
      </div>,
      {wrapper: Providers}
    )

    function inputAt() {
      const pane = container.getBoundingClientRect()
      const box = rootInputBox()

      return {x: box.left - pane.left, y: box.top - pane.top}
    }

    const input = page.getByRole('textbox', {name: 'Prompt'})
    await expect.element(input).toBeVisible()
    const opened = inputAt()

    await page.viewport(width, 800)
    await input.fill(text)

    await expect.poll(inputAt).not.toEqual(opened)
    await expect
      .poll(() => onPlaced.mock.lastCall?.[0])
      .toMatchObject(inputAt())
  }
)

it('keeps the Sandbox notice told at an empty Tree’s first Reply on screen once that Reply is on the canvas', async () => {
  await renderCanvas({
    prompts: [],
    replies: [],
    settings: {permissionMode: 'supervised'},
    providers: [
      {
        provider: 'claude',
        status: 'ready',
        account: {email: 'sam@example.com', plan: 'Max'},
        capabilities: CAPABILITIES.claude,
        sandbox: {available: false, reason: 'blocked-by-apparmor'},
        signedOutBy: null,
        program: null,
      },
    ],
  })

  await page.getByRole('textbox', {name: 'Prompt'}).fill('Hello?')
  await userEvent.keyboard('{Enter}')

  await expect.element(canvas().getByText('Writing…')).toBeVisible()
  await expect
    .element(
      page.getByRole('dialog', {
        name: 'Commands can reach more on this computer',
      })
    )
    .toBeVisible()
})

function slideout() {
  return page.getByRole('dialog', {name: 'Chat'})
}

function slideoutInput() {
  return slideout().getByRole('textbox', {name: 'Prompt'})
}

function chatButtonOf(replyText: string) {
  return nodeOf(replyText)
    .getByRole('button', {name: 'Open in Chat mode'})
    .first()
}

function chatTurns() {
  return [...slideout().element().querySelectorAll('[data-chat-turn]')].map(
    turn => {
      const label = [
        ...turn.querySelectorAll('[role="img"], [data-slot="badge"]'),
      ]
        .map(part => part.textContent)
        .join('')

      return turn.textContent.replace(label, '').trim()
    }
  )
}

function threadToReplyFour() {
  return [
    edge(1, 11),
    edge(11, 2),
    edge(2, 12),
    edge(12, 4),
    edge(4, 14),
  ].toSorted()
}

async function openChatAt(replyText: string) {
  return chatButtonOf(replyText).click()
}

function slideoutWidth() {
  return slideout().element().getBoundingClientRect().width
}

it('switches the slideout to another Reply’s Thread with its Input focused, and closes it when a canvas Input takes focus, leaving focus there', async () => {
  await renderCanvas(forkedTree())
  await expect.element(page.getByText('Reply five')).toBeVisible()

  await openChatAt('Reply three')
  await expect
    .poll(chatTurns)
    .toEqual(['Prompt one', 'Reply one', 'Prompt three', 'Reply three'])
  await openChatAt('Reply four')

  await expect
    .poll(chatTurns)
    .toEqual([
      'Prompt one',
      'Reply one',
      'Prompt two',
      'Reply two',
      'Prompt four',
      'Reply four',
    ])
  await expect.element(slideoutInput()).toHaveFocus()
  await hoverAway()
  await expect.poll(highlightedEdges).toEqual(threadToReplyFour())

  await clickInputUnder('Reply two')
  await expect.element(slideout()).not.toBeInTheDocument()
  await expect.element(inputUnder('Reply two')).toHaveFocus()
  await hoverAway()
  await expect
    .poll(highlightedEdges)
    .toEqual([edge(1, 11), edge(11, 2), edge(2, 12)].toSorted())
})

it('tells main which Tree the canvas shows and that chat mode is open, so a Report carries its shape', async () => {
  const {main} = await renderCanvas(
    forkedTree(),
    null,
    <ReportProblemButton reportFor={{kind: 'something-else'}} />
  )

  await expect.element(page.getByText('Reply five')).toBeVisible()
  await openChatAt('Reply three')
  await expect.element(slideout()).toBeVisible()
  await page.getByRole('button', {name: 'Report a problem…'}).click()

  await expect
    .poll(() =>
      main.sent.findLast(command => command.type === 'reports.preview')
    )
    .toMatchObject({treeId, chatOpen: true})
})

function chatRail() {
  return page.getByRole('button', {
    name: 'Open the Active Thread in Chat mode',
  })
}

function chatRailChevronOpacity() {
  const chevron = chatRail().element().querySelector('svg')?.parentElement

  if (!chevron) throw new Error('The rail has no chevron')

  return getComputedStyle(chevron).opacity
}

async function tabStops() {
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur()
  }

  const stops: Element[] = []

  for (let step = 0; step < 300; step++) {
    await userEvent.keyboard('{Tab}')
    const now = document.activeElement

    if (!now || now === document.body || stops.includes(now)) break

    stops.push(now)
  }

  return stops
}

it('opens the slideout on the Active Thread from a rail down the canvas’s right edge, shown without a hover, out of the Tab order and gone while the slideout is open', async () => {
  await renderCanvas(forkedTree())
  await expect.element(page.getByText('Reply five')).toBeVisible()
  await hoverAway()
  await expect.poll(chatRailChevronOpacity).toBe('1')

  const rail = chatRail().element().getBoundingClientRect()
  const pane = canvas().element().getBoundingClientRect()
  expect(rail.right).toBe(pane.right)
  expect(rail.height).toBe(pane.height)

  await chatRail().click()
  await expect
    .poll(chatTurns)
    .toEqual([
      'Prompt one',
      'Reply one',
      'Prompt two',
      'Reply two',
      'Prompt five',
      'Reply five',
    ])
  await expect.element(chatRail()).not.toBeInTheDocument()

  await slideout().getByRole('button', {name: 'Close'}).click()
  await expect.element(slideout()).not.toBeInTheDocument()
  expect(await tabStops()).not.toContain(chatRail().element())

  await clickInputUnder('Reply three')
  await chatRail().click()
  await expect
    .poll(chatTurns)
    .toEqual(['Prompt one', 'Reply one', 'Prompt three', 'Reply three'])
})

it('branches from the slideout into a Reply that already has a response, and follows the new Branch', async () => {
  const {main} = await renderCanvas(forkedTree())
  await expect.element(page.getByText('Reply five')).toBeVisible()

  await openChatAt('Reply one')
  await expect.poll(chatTurns).toEqual(['Prompt one', 'Reply one'])

  await slideoutInput().fill('A third way')
  await userEvent.keyboard('{Enter}')

  await expect
    .element(nodeOf('Reply one').getByRole('button', {name: '3 Branches'}))
    .toBeVisible()
  expect(main.sent.filter(command => command.type === 'prompt.send')).toEqual([
    expect.objectContaining({parentReplyId: uuid(11), text: 'A third way'}),
  ])

  await expect
    .poll(chatTurns)
    .toEqual(['Prompt one', 'Reply one', 'A third way', 'Writing…'])
  await expect.element(slideoutInput()).toHaveFocus()
  await slideoutInput().fill('And then?')
  await expect
    .element(slideout().getByRole('button', {name: 'Stop'}))
    .toBeVisible()

  const sentPromptId = nodeOf('A third way').element().getAttribute('data-id')

  await hoverAway()
  await expect
    .poll(highlightedEdges)
    .toEqual(
      expect.arrayContaining([edge(1, 11), `${uuid(11)}-${sentPromptId}`])
    )
  expect(highlightedEdges()).toHaveLength(3)
})

it('hands focus back to the button that opened the slideout when it closes after a send from its Input', async () => {
  await renderCanvas(forkedTree())
  await expect.element(page.getByText('Reply five')).toBeVisible()

  await openChatAt('Reply five')
  await slideoutInput().fill('And then?')
  await userEvent.keyboard('{Enter}')
  await expect.poll(chatTurns).toContain('Writing…')
  await expect.element(slideoutInput()).toHaveFocus()

  await slideout().getByRole('button', {name: 'Close'}).click()
  await expect.element(slideout()).not.toBeInTheDocument()
  await expect.element(chatButtonOf('Reply five')).toHaveFocus()
})

it('opens the Model picker of a Reply’s Input on the canvas', async () => {
  await renderCanvas(forkedTree())
  await expect.element(page.getByText('Reply five')).toBeVisible()

  await nodeOf('Reply five').getByRole('combobox', {name: 'Model'}).click()
  await expect.element(page.getByRole('option', {name: 'Fake'})).toBeVisible()
})

function transitionOf(element: Element, property: string) {
  return element
    .getAnimations()
    .find(
      animation =>
        animation instanceof CSSTransition &&
        animation.transitionProperty === property
    )
}

function sliding(element: Element) {
  return transitionOf(element, 'translate') !== undefined
}

function fading(element: Element) {
  return transitionOf(element, 'opacity') !== undefined
}

async function setPlaybackRate(playbackRate: number) {
  await cdp().send('Animation.setPlaybackRate', {playbackRate})
}

async function freezeAnimations() {
  await cdp().send('Animation.enable')
  await setPlaybackRate(0)
  onTestFinished(async () => setPlaybackRate(1))
}

async function freezeAnimationsAndTimers() {
  await freezeAnimations()
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  onTestFinished(() => {
    vi.useRealTimers()
  })
}

function turnSlides() {
  return [...document.querySelectorAll('.react-flow__node')].flatMap(node => {
    const slide = transitionOf(node, 'transform')

    return slide ? [slide] : []
  })
}

function connectionsShown() {
  const connections = document.querySelector('.react-flow__edges')

  if (!connections) throw new Error('The connections are not drawn')

  return getComputedStyle(connections).opacity !== '0' || fading(connections)
}

function nodesOfKind(kind: 'exchange' | 'reply') {
  return document.querySelectorAll(`.react-flow__node-${kind}`).length
}

async function everyFrameUntil(check: () => boolean) {
  if (check()) return

  await new Promise(requestAnimationFrame)

  await everyFrameUntil(check)
}

it('shows the connections after an orientation switch where no Turn moves, with no timer running', async () => {
  clock = 0
  await renderCanvas({
    prompts: [prompt(1, null, 'Prompt one')],
    replies: [reply(11, 1, 'Reply one')],
  })
  await expect.element(page.getByText('Reply one')).toBeVisible()
  await settledViewport()

  await page.getByRole('button', {name: 'Horizontal'}).click()
  await expect.element(canvas().getByText('Reply one')).toBeVisible()
  await page.getByRole('button', {name: 'Vertical'}).click()
  await expect.poll(connectionsShown).toBe(true)

  // `expect.poll` would advance the frozen timers.
  await freezeAnimationsAndTimers()
  await page.getByRole('button', {name: 'Horizontal'}).click()
  await everyFrameUntil(() => nodesOfKind('exchange') === 1)
  await page.getByRole('button', {name: 'Vertical'}).click()
  await everyFrameUntil(() => nodesOfKind('reply') === 1)
  expect(turnSlides()).toEqual([])
  await everyFrameUntil(connectionsShown)
})

it('slides the Turns and hides the connections when the orientation changes in Settings', async () => {
  const {main} = await renderCanvas(forkedTree())
  await expect.element(page.getByText('Reply five')).toBeVisible()
  await settledViewport()

  await freezeAnimationsAndTimers()
  main.publish({
    type: 'SETTINGS_CHANGED',
    settings: {...DEFAULT_SETTINGS, canvasOrientation: 'horizontal'},
  })
  await expect.poll(() => turnSlides().length).toBeGreaterThan(0)
  expect(connectionsShown()).toBe(false)

  await setPlaybackRate(1)
  await expect.poll(connectionsShown).toBe(true)
})

async function emulateReducedMotion(value: 'reduce' | '') {
  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{name: 'prefers-reduced-motion', value}],
  })
}

it('opens, widens and closes the slideout without sliding, fading or growing when the OS asks for reduced motion', async () => {
  await emulateReducedMotion('reduce')
  onTestFinished(async () => emulateReducedMotion(''))
  await renderCanvas(forkedTree())
  await expect.element(page.getByText('Reply five')).toBeVisible()

  // Held at its start, a transition the slideout starts is still there to see.
  await freezeAnimations()
  await openChatAt('Reply four')
  await expect.element(slideout()).toBeInTheDocument()
  const panel = slideout().element()
  expect(sliding(panel)).toBe(false)
  expect(fading(panel)).toBe(false)

  await slideout().getByRole('button', {name: 'Full screen'}).click()
  expect(transitionOf(panel, 'width')).toBeUndefined()

  await slideout().getByRole('button', {name: 'Close'}).click()
  expect(sliding(panel)).toBe(false)
  expect(fading(panel)).toBe(false)
  await expect.poll(() => panel.isConnected).toBe(false)
})

it('zooms and switches orientation without gliding or hiding the connections when the OS asks for reduced motion', async () => {
  await emulateReducedMotion('reduce')
  onTestFinished(async () => emulateReducedMotion(''))
  await renderCanvas(forkedTree())
  await expect.element(page.getByText('Reply five')).toBeVisible()
  await expect.poll(viewport).not.toContain('translate(0px, 0px)')
  await settledViewport()

  const loaded = zoomOf()
  await page.getByRole('button', {name: 'Zoom in'}).click()
  expect(zoomOf()).toBeCloseTo(loaded * 1.2, 2)

  let hidden = false

  const observer = new MutationObserver(() => {
    hidden ||= document.querySelector('.canvas-switching') !== null
  })

  observer.observe(document.body, {
    attributes: true,
    attributeFilter: ['class'],
    subtree: true,
  })
  onTestFinished(() => observer.disconnect())

  await page.getByRole('button', {name: 'Horizontal'}).click()

  const gliding = [...document.querySelectorAll('.react-flow__node')].filter(
    node => node.getAnimations().length > 0
  )

  expect(gliding).toEqual([])
  await expect
    .poll(() => document.querySelectorAll('.react-flow__node-exchange').length)
    .toBeGreaterThan(0)
  expect(hidden).toBe(false)
})

function fieldElsewhere() {
  const field = document.createElement('input')

  field.setAttribute('aria-label', 'Tree name')
  document.body.append(field)
  onTestFinished(() => field.remove())

  return page.getByRole('textbox', {name: 'Tree name'})
}

it('scrolls the slideout to the Reply it opened from, expands to cover the canvas, and closes with Esc unless the user is typing elsewhere, or with its close control, handing focus back to the button that opened it', async () => {
  clock = 0
  await renderCanvas({
    prompts: [prompt(1, null, 'Prompt one'), prompt(2, 11, 'Prompt two')],
    replies: [
      reply(11, 1, `Reply one\n\n${longReply}`),
      reply(12, 2, `Reply two\n\n${longReply}`),
    ],
  })
  await expect.element(page.getByText('Prompt two')).toBeVisible()

  await openChatAt('Reply two')
  await expect.element(slideout()).toBeVisible()

  const scroller = slideout().element().querySelector('.overflow-y-auto')

  const turn = slideout()
    .element()
    .querySelector(`[data-chat-turn="${uuid(12)}"]`)

  if (!scroller || !turn) throw new Error('The slideout does not scroll')

  expect(scroller.scrollTop).toBeGreaterThan(0)
  expect(
    turn.getBoundingClientRect().top - scroller.getBoundingClientRect().top
  ).toBeLessThan(40)

  const canvasWidth = canvas().element().getBoundingClientRect().width

  expect(slideoutWidth()).toBeLessThan(canvasWidth / 2)

  await fieldElsewhere().fill('A name')
  await userEvent.keyboard('{Escape}')
  expect(slideout().element()).toHaveAttribute('data-open')

  await slideout().getByRole('button', {name: 'Full screen'}).click()
  await expect.poll(slideoutWidth).toBe(canvasWidth)
  await slideout().getByRole('button', {name: 'Exit full screen'}).click()
  await expect.poll(slideoutWidth).toBeLessThan(canvasWidth / 2)

  await userEvent.keyboard('{Escape}')
  await expect.element(slideout()).not.toBeInTheDocument()
  await expect.element(chatButtonOf('Reply two')).toHaveFocus()

  await openChatAt('Reply two')
  await openChatAt('Reply one')
  await slideout().getByRole('button', {name: 'Close'}).click()
  await expect.element(slideout()).not.toBeInTheDocument()
  await expect.element(chatButtonOf('Reply one')).toHaveFocus()
})

function finishStopped(main: ReturnType<typeof fakeMain>, replyId: string) {
  main.publish({treeId, replyId, type: 'RUN_FINISHED', status: 'stopped'})
}

function endingIn(status: Reply['status'], text = 'Reply two'): Saved {
  clock = 0

  return {
    prompts: [prompt(1, null, 'Prompt one'), prompt(2, 11, 'Prompt two')],
    replies: [
      reply(11, 1, 'Reply one'),
      {
        ...reply(12, 2, text),
        status,
        failure:
          status === 'failed'
            ? {code: 'connection-lost', message: 'ECONNRESET'}
            : null,
      },
    ],
  }
}

it('gives a stopped Reply an Input and shows a failed one only as a Failed chip with Retry, with no Input, on the canvas and in the slideout', async () => {
  clock = 0
  const saved = forkedTree()

  saved.replies = saved.replies.map(one => {
    if (one.id === uuid(12)) return {...one, status: 'stopped'}

    if (one.id === uuid(13)) {
      return {
        ...one,
        status: 'failed',
        failure: {code: 'disk-full', message: 'ENOSPC'},
      }
    }

    return one
  })

  const {main} = await renderCanvas(saved)
  await chipDrawn()
  await expect.element(chip().getByText('Disk full')).toBeVisible()

  expect(document.querySelectorAll('textarea')).toHaveLength(4)
  await expect.element(inputUnder('Reply two')).toBeInTheDocument()
  expect(chipNode().getByRole('textbox').query()).toBeNull()
  await expect
    .element(chip().getByRole('button', {name: 'Retry'}))
    .toBeVisible()
  expect(chip().element().textContent).toBe('FailedDisk fullRetry')
  expect(shownOnCanvas('Prompt three')).toEqual([])
  expect(canvas().getByText('Reply three').query()).toBeNull()

  await openChatAt('Reply four')
  main.sends.failure = {code: 'connection-lost', message: 'ECONNRESET'}
  await slideoutInput().fill('A thought')
  await userEvent.keyboard('{Enter}')
  await expect.element(slideout().getByText('Connection lost')).toBeVisible()

  expect(chatTurns()).toEqual([
    'Prompt one',
    'Reply one',
    'Prompt two',
    'Reply twoStopped',
    'Prompt four',
    'Reply four',
    'FailedConnection lostRetry',
  ])
  await expect.element(slideoutInput()).toHaveValue('A thought')
  await expect
    .element(slideout().getByRole('button', {name: 'Retry'}))
    .toBeVisible()
})

function finish(
  main: ReturnType<typeof fakeMain>,
  replyId: string,
  status: 'complete' | 'failed'
) {
  main.publish({
    treeId,
    replyId,
    type: 'RUN_FINISHED',
    status,
    ...(status === 'failed' && {
      failure: {code: 'connection-lost', message: 'ECONNRESET'},
    }),
  })
}

it('retries a failed Reply in place: its Prompt and the same Reply stream again from nothing, and a failed Retry collapses back to the chip', async () => {
  const {main} = await renderCanvas(endingIn('failed', 'Cut off'))
  await chipDrawn()
  await expect.element(chip().getByText('Connection lost')).toBeVisible()
  expect(shownOnCanvas('Prompt two')).toEqual([])

  await chip().getByRole('button', {name: 'Retry'}).click()

  expect(main.sent.filter(command => command.type === 'reply.retry')).toEqual([
    {type: 'reply.retry', treeId, replyId: uuid(12)},
  ])
  await expect.element(page.getByText('Writing…')).toBeVisible()
  await expect.poll(() => shownOnCanvas('Prompt two')).toHaveLength(1)
  expect(page.getByText('Cut off').query()).toBeNull()
  expect(page.getByText('Connection lost').query()).toBeNull()
  await expect
    .element(page.getByRole('status').getByText('1 streaming'))
    .toBeVisible()
  expect(nodeCount()).toBe(4)

  const ids = {treeId, replyId: uuid(12)}
  main.publish({...ids, type: 'RUN_STARTED'})
  main.publish({...ids, type: 'TEXT_DELTA', delta: 'Second try'})
  await expect.element(page.getByText('Second try')).toBeVisible()

  finish(main, uuid(12), 'failed')
  await expect.element(chip().getByText('Connection lost')).toBeVisible()
  expect(shownOnCanvas('Prompt two')).toEqual([])
  expect(page.getByText('Second try').query()).toBeNull()
  await expect.element(inputUnder('Reply one')).toHaveValue('Prompt two')
})

function modelIn(input: Locator) {
  return input
    .element()
    .closest('form')
    ?.querySelector('[role="combobox"][aria-label="Model"]')?.textContent
}

it('sends the restored Prompt unchanged as Retry would, on its Model, in place of the failed one so the Reply above stays no Fork, before the Turns are fetched again', async () => {
  const saved = endingIn('failed', 'Cut off')
  saved.replies = saved.replies.map(one =>
    one.id === uuid(12) ? {...one, model: 'swift'} : one
  )

  const {main} = await renderCanvas(saved)
  await chipDrawn()
  await expect.element(inputUnder('Reply one')).toHaveValue('Prompt two')
  expect(modelIn(inputUnder('Reply one'))).toContain('Swift')
  main.turnsLoads.held = new Promise(() => {})

  await inputUnder('Reply one').click()
  await userEvent.keyboard('{Enter}')

  await expect.element(page.getByText('Writing…')).toBeVisible()
  expect(main.sent.filter(command => command.type === 'prompt.send')).toEqual([
    {
      type: 'prompt.send',
      treeId,
      parentReplyId: uuid(11),
      text: 'Prompt two',
      model: {provider: 'claude', model: 'swift'},
    },
  ])
  expect(chip().query()).toBeNull()
  await expect.poll(() => shownOnCanvas('Prompt two')).toHaveLength(1)
  expect(nodeCount()).toBe(4)
  expect(
    nodeOf('Reply one')
      .getByRole('button', {name: /Branches/})
      .query()
  ).toBeNull()
})

it('shows the Input a Prompt refused for a reached limit went back to as the Limit card, keeping the Prompt as its draft', async () => {
  const resetsAt = new Date(Date.now() + 2 * 24 * 60 * 60_000).toISOString()
  const saved = endingIn('failed', 'Cut off')

  saved.replies = saved.replies.map(one =>
    one.id === uuid(12)
      ? {
          ...one,
          model: 'swift',
          failure: {code: 'limit-reached', message: 'Swift weekly', resetsAt},
        }
      : one
  )
  saved.usage = {
    claude: {
      windows: [
        {
          id: 'swift',
          minutes: 10_080,
          model: 'Swift',
          usedPercent: 100,
          resetsAt,
        },
      ],
      onCredits: false,
      readable: true,
      updatedAt: new Date().toISOString(),
    },
    chatgpt: null,
  }

  await renderCanvas(saved)
  await chipDrawn()
  const replyOne = nodeOf('Reply one')

  await expect
    .element(replyOne.getByText(/^Claude’s Swift weekly limit is reached\./u))
    .toBeVisible()
  expect(inputUnder('Reply one').query()).toBeNull()

  await replyOne.getByRole('combobox', {name: 'Model'}).click()
  await page.getByRole('option', {name: 'Fake'}).click()
  await expect.element(inputUnder('Reply one')).toHaveValue('Prompt two')
})

const SHOT: Attachment = {
  id: uuid(901),
  name: 'shot.png',
  mediaType: 'image/png',
  size: 3,
  shrunkSize: null,
  folderPath: null,
  missing: false,
  extraction: null,
}

const NOTES: Attachment = {
  id: uuid(902),
  name: 'notes.pdf',
  mediaType: 'application/pdf',
  size: 2048,
  shrunkSize: null,
  folderPath: null,
  missing: false,
  extraction: null,
}

function withAttachments(saved: Saved, promptN: number): Saved {
  return {
    ...saved,
    prompts: saved.prompts.map(one =>
      one.id === uuid(promptN) ? {...one, attachments: [SHOT, NOTES]} : one
    ),
  }
}

it('sends a failed Prompt back to its Input with its files, and sends them again by the same ids, shown on the new Prompt', async () => {
  const {main} = await renderCanvas(
    withAttachments(endingIn('failed', 'Cut off'), 2)
  )

  await chipDrawn()
  const input = nodeOf('Reply one')

  await expect
    .element(input.getByRole('group', {name: 'shot.png'}))
    .toBeVisible()
  await expect
    .element(input.getByRole('group', {name: 'notes.pdf'}))
    .toBeVisible()

  await inputUnder('Reply one').click()
  await userEvent.keyboard('{Enter}')

  await expect.element(page.getByText('Writing…')).toBeVisible()
  expect(
    main.sent.flatMap(command =>
      command.type === 'prompt.send' ? [command.attachmentIds] : []
    )
  ).toEqual([[SHOT.id, NOTES.id]])

  const sent = nodeOf('Prompt two')

  await expect
    .element(sent.getByRole('img', {name: 'shot.png'}))
    .toHaveAttribute('src', attachmentUrl(SHOT.id))
  await expect
    .element(sent.getByRole('group', {name: 'notes.pdf'}).getByText('2 KiB'))
    .toBeVisible()
  await expect
    .element(input.getByRole('group', {name: 'shot.png'}))
    .not.toBeInTheDocument()
})

it('lists above a Prompt’s text the files the user changed by hand before sending it, each with what happened to it, and no such row on a Prompt with none', async () => {
  const saved = forkedTree()
  const edited = saved.prompts.find(one => one.id === uuid(1))

  if (!edited) throw new Error('No Prompt one')

  edited.userEdit = [
    {path: 'notes/plan.md', change: 'created', size: 1200},
    {path: 'src/app.ts', change: 'edited', size: 64},
    {path: 'old.txt', change: 'deleted', size: null},
  ]

  await renderCanvas(saved)
  await expect.element(page.getByText('Reply five')).toBeVisible()

  const edits = nodeOf('Prompt one').getByRole('group', {
    name: 'Edited by you',
  })

  await expect.element(edits.getByText('Edited by you')).toBeVisible()
  await expect
    .element(edits.getByRole('group', {name: 'Created notes/plan.md'}))
    .toHaveTextContent('plan.mdCreated · 1.2 KiB')
  await expect
    .element(edits.getByRole('group', {name: 'Edited src/app.ts'}))
    .toHaveTextContent('app.tsEdited · 64 bytes')
  await expect
    .element(edits.getByRole('group', {name: 'Deleted old.txt'}))
    .toHaveTextContent('old.txtDeleted')
  expect(edits.getByRole('button').elements()).toHaveLength(0)

  expect(nodeOf('Prompt one').element().textContent).toMatch(
    /Edited by you.*Prompt one/u
  )
  expect(
    page.getByRole('group', {name: 'Edited by you'}).elements()
  ).toHaveLength(1)
})

const MIB = 1024 * 1024

function media(
  n: number,
  name: string,
  mediaType: Attachment['mediaType'],
  size: number
): Attachment {
  return {
    id: uuid(n),
    name,
    mediaType,
    size,
    shrunkSize: null,
    folderPath: null,
    missing: false,
    extraction: null,
  }
}

function promptWith(sent: Prompt, attachments: Attachment[]): Prompt {
  return {...sent, attachments}
}

function mediaTree(provider: Reply['provider'] = 'claude'): Saved {
  clock = 0

  function sized(answer: Reply): Reply {
    return {...answer, provider, contextSize: 10_000}
  }

  return {
    prompts: [
      promptWith(prompt(1, null, 'Prompt one'), [
        media(911, 'first.png', 'image/png', 9 * MIB),
        media(912, 'paper.pdf', 'application/pdf', 3 * MIB),
        media(913, 'notes.txt', 'text/plain', 100),
      ]),
      promptWith(prompt(2, 11, 'Prompt two'), [
        media(921, 'second.png', 'image/png', 9 * MIB),
      ]),
      promptWith(prompt(3, 12, 'Prompt three'), [
        media(931, 'third.png', 'image/png', 9 * MIB),
        media(932, 'fourth.png', 'image/png', 9 * MIB),
      ]),
    ],
    replies: [
      sized(reply(11, 1, 'Reply one')),
      sized(reply(12, 2, 'Reply two')),
      sized(reply(13, 3, 'Reply three')),
    ],
  }
}

async function openDetailsOf(replyText: string) {
  const node = nodeOf(replyText)

  await node.getByRole('button', {name: 'Context size details'}).click()

  return node.getByRole('complementary', {name: 'Context size details'})
}

it('shows in a Claude Reply’s Context size details how much of Claude’s media budget its Thread uses, and how many earlier attachments now go by path only', async () => {
  await renderCanvas(mediaTree())
  await expect.element(page.getByText('Reply three')).toBeVisible()

  const first = await openDetailsOf('Reply one')

  await expect
    .element(first)
    .toMatchTextContent(/Inline media16\.0 \/ 20 MiB · 2 \/ 90 files$/)

  await expect
    .element(await openDetailsOf('Reply two'))
    .toMatchTextContent(
      /Inline media16\.0 \/ 20 MiB · 2 \/ 90 files1 earlier attachment now goes by path only$/
    )
  await expect
    .element(await openDetailsOf('Reply three'))
    .toMatchTextContent(
      /Inline media12\.0 \/ 20 MiB · 1 \/ 90 files3 earlier attachments now go by path only$/
    )
})

function thumbnailIn(turn: Locator, name: string) {
  return turn.getByRole('button', {name: `Open ${name}`})
}

it('says on an earlier Prompt’s attachment that it now goes by path only, once Claude’s media budget has left it out of the Thread the Prompt is shown on', async () => {
  await renderCanvas(mediaTree())
  await expect.element(page.getByText('Reply three')).toBeVisible()
  await clickInputUnder('Reply three')

  const one = nodeOf('Prompt one')
  const two = nodeOf('Prompt two')
  const three = nodeOf('Prompt three')

  await expect
    .element(one.getByRole('group', {name: 'paper.pdf'}))
    .toMatchTextContent(/3 MiB · Sent by path only now$/)
  await expect
    .element(thumbnailIn(one, 'first.png'))
    .toHaveAccessibleDescription('Sent by path only now')
  await expect
    .element(one.getByRole('group', {name: 'notes.txt'}))
    .toMatchTextContent(/100 bytes$/)
  await expect
    .element(thumbnailIn(two, 'second.png'))
    .toHaveAccessibleDescription('Sent by path only now')
  await expect
    .element(thumbnailIn(three, 'third.png'))
    .toHaveAccessibleDescription('')
  await expect
    .element(thumbnailIn(three, 'fourth.png'))
    .toHaveAccessibleDescription('')

  await clickInputUnder('Reply one')
  await expect
    .element(one.getByRole('group', {name: 'paper.pdf'}))
    .toMatchTextContent(/3 MiB$/)
  await expect
    .element(thumbnailIn(one, 'first.png'))
    .toHaveAccessibleDescription('')
})

it('says so in the slideout by the slideout’s Thread, marking the thumbnail, and keeps saying so while another Branch’s Input is active', async () => {
  const tree = mediaTree()

  await renderCanvas({
    prompts: [...tree.prompts, prompt(4, 11, 'Prompt four')],
    replies: [
      ...tree.replies,
      {...reply(14, 4, 'Reply four'), provider: 'claude'},
    ],
  })
  await expect.element(page.getByText('Reply four')).toBeVisible()

  await openChatAt('Reply three')
  await expect
    .element(thumbnailIn(slideout(), 'first.png'))
    .toHaveAccessibleDescription('Sent by path only now')
  await expect
    .element(
      slideout()
        .getByRole('group', {name: 'first.png'})
        .getByRole('img', {name: 'Sent by path only now'})
    )
    .toBeVisible()

  inputUnder('Reply four').element().focus()
  await expect
    .element(thumbnailIn(nodeOf('Prompt one'), 'first.png'))
    .toHaveAccessibleDescription('')
  await expect
    .element(thumbnailIn(slideout(), 'first.png'))
    .toHaveAccessibleDescription('Sent by path only now')
})

function missingIn(saved: Saved, ...names: string[]): Saved {
  return {
    ...saved,
    prompts: saved.prompts.map(one => ({
      ...one,
      attachments: one.attachments.map(attachment =>
        names.includes(attachment.name)
          ? {...attachment, missing: true}
          : attachment
      ),
    })),
  }
}

it('says “File missing” on a sent attachment whose copy can’t be read, in place of its usual words, and draws a missing image as a file, on the canvas and in the slideout', async () => {
  await renderCanvas(
    missingIn(mediaTree(), 'first.png', 'paper.pdf', 'notes.txt')
  )
  await expect.element(page.getByText('Reply three')).toBeVisible()
  await clickInputUnder('Reply three')
  await openChatAt('Reply three')

  for (const surface of [nodeOf('Prompt one'), slideout()]) {
    await expect
      .element(surface.getByRole('group', {name: 'paper.pdf'}))
      .toMatchTextContent(/3 MiB · File missing$/)
    await expect
      .element(surface.getByRole('group', {name: 'notes.txt'}))
      .toMatchTextContent(/100 bytes · File missing$/)

    const image = surface.getByRole('group', {name: 'first.png'})

    await expect.element(image).toMatchTextContent(/9 MiB · File missing$/)
    expect(image.getByRole('img').query()).toBeNull()
  }
})

it('shows a failed root Prompt as the chip over the root Input holding it, and sends from there a new root, keeping the Tree', async () => {
  clock = 0

  const {main} = await renderCanvas({
    prompts: [prompt(1, null, 'First try')],
    replies: [
      {
        ...reply(11, 1, 'Cut off'),
        status: 'failed',
        failure: {code: 'connection-lost', message: 'ECONNRESET'},
      },
    ],
  })

  await chipDrawn()
  await expect.element(chip().getByText('Connection lost')).toBeVisible()
  expect(nodeCount()).toBe(1)
  expect(shownOnCanvas('First try')).toEqual([])
  expect(canvas().getByText('Cut off').query()).toBeNull()

  const rootInput = chipNode().getByRole('textbox', {name: 'Prompt'})
  await expect.element(rootInput).toHaveValue('First try')
  expect(rootInput.element().getBoundingClientRect().top).toBeGreaterThan(
    chip().element().getBoundingClientRect().bottom
  )

  await rootInput.click()
  await userEvent.keyboard('{Enter}')

  await expect.element(page.getByText('Writing…')).toBeVisible()
  await expect.poll(() => shownOnCanvas('First try')).toHaveLength(1)
  expect(chip().query()).toBeNull()
  expect(nodeCount()).toBe(2)
  expect(
    main.sent.flatMap(command =>
      command.type === 'prompt.send' || command.type === 'trees.delete'
        ? [command]
        : []
    )
  ).toEqual([
    {
      type: 'prompt.send',
      treeId,
      parentReplyId: null,
      text: 'First try',
      model: {provider: 'claude', model: 'fake'},
    },
  ])
})

it('shows a root Reply that fails with the slideout open on it only as the chip, its Prompt back in the slideout’s Input, and sends from there a new root', async () => {
  clock = 0

  const {main} = await renderCanvas({
    prompts: [prompt(1, null, 'First try')],
    replies: [{...reply(11, 1, ''), status: 'streaming', content: []}],
  })

  await expect.element(page.getByText('Writing…')).toBeVisible()
  await openChatAt('Writing…')
  finish(main, uuid(11), 'failed')

  await expect.element(slideout().getByText('Connection lost')).toBeVisible()
  expect(chatTurns()).toEqual(['FailedConnection lostRetry'])
  await expect.element(slideoutInput()).toHaveValue('First try')

  await slideoutInput().click()
  await userEvent.keyboard('{Enter}')

  await expect.element(slideout().getByText('Writing…')).toBeVisible()
  expect(main.sent.filter(command => command.type === 'prompt.send')).toEqual([
    {
      type: 'prompt.send',
      treeId,
      parentReplyId: null,
      text: 'First try',
      model: {provider: 'claude', model: 'fake'},
    },
  ])
})

it('stops the streaming Reply at the end of the Active Thread with Esc, unless the user is typing elsewhere', async () => {
  const {main} = await renderCanvas(endingIn('streaming', ''))
  await expect.element(page.getByText('Writing…')).toBeVisible()

  await fieldElsewhere().fill('A name')
  await userEvent.keyboard('{Escape}')
  expect(main.sent.map(command => command.type)).not.toContain('reply.stop')

  await page.getByRole('button', {name: 'Zoom in'}).click()
  await userEvent.keyboard('{Escape}')

  expect(main.sent.filter(command => command.type === 'reply.stop')).toEqual([
    {type: 'reply.stop', treeId, replyId: uuid(12)},
  ])

  finishStopped(main, uuid(12))
  await expect.element(page.getByText('Stopped')).toBeVisible()
  await expect.element(inputUnder('Stopped')).toBeInTheDocument()
})

it('shares a Stop from Esc with the Reply’s button: Stopping… until it ends, sent once, and a refusal shown', async () => {
  const {main} = await renderCanvas(endingIn('streaming', ''))
  await expect.element(page.getByText('Writing…')).toBeVisible()
  main.stops.refusal = 'Claude is not running.'

  await userEvent.keyboard('{Escape}')

  await expect.element(page.getByText('Claude is not running.')).toBeVisible()
  await expect.element(page.getByRole('button', {name: 'Stop'})).toBeEnabled()

  main.stops.refusal = null
  await userEvent.keyboard('{Escape}')
  await expect
    .element(page.getByRole('button', {name: 'Stopping…'}))
    .toBeDisabled()
  await userEvent.keyboard('{Escape}')

  expect(main.sent.filter(command => command.type === 'reply.stop')).toEqual([
    {type: 'reply.stop', treeId, replyId: uuid(12)},
    {type: 'reply.stop', treeId, replyId: uuid(12)},
  ])
  expect(page.getByText('Claude is not running.').query()).toBeNull()
})

it('stops the slideout’s streaming Reply with Esc from its Input rather than closing the slideout', async () => {
  const {main} = await renderCanvas(endingIn('streaming', ''))
  await expect.element(page.getByText('Writing…')).toBeVisible()

  await openChatAt('Writing…')
  await expect.element(slideout()).toBeVisible()
  await expect.element(slideout().getByText('Writing…')).toBeVisible()
  await expect.element(slideoutInput()).toHaveFocus()

  await userEvent.keyboard('{Escape}')

  expect(main.sent.filter(command => command.type === 'reply.stop')).toEqual([
    {type: 'reply.stop', treeId, replyId: uuid(12)},
  ])
  expect(slideout().element()).toHaveAttribute('data-open')

  finishStopped(main, uuid(12))
  await expect.element(slideout().getByText('Stopped')).toBeVisible()

  await userEvent.keyboard('{Escape}')
  await expect.element(slideout()).not.toBeInTheDocument()
})

it('leaves a streaming Reply going when Esc closes the slideout’s Model picker', async () => {
  const {main} = await renderCanvas(endingIn('streaming', ''))
  await expect.element(page.getByText('Writing…')).toBeVisible()

  await openChatAt('Writing…')
  await slideout().getByRole('combobox', {name: 'Model'}).click()
  const option = page.getByRole('option', {name: 'Fake'})
  await expect.element(option).toBeVisible()

  await userEvent.keyboard('{Escape}')

  await expect.element(option).not.toBeInTheDocument()
  expect(main.sent.map(command => command.type)).not.toContain('reply.stop')
})

it('leaves a streaming Reply going on Esc with the Setting off, on the canvas and in the slideout, which Esc closes', async () => {
  const {main} = await renderCanvas({
    ...endingIn('streaming', ''),
    settings: {escStopsReply: false},
  })

  await expect.element(page.getByText('Writing…')).toBeVisible()

  await page.getByRole('button', {name: 'Zoom in'}).click()
  await userEvent.keyboard('{Escape}')

  await openChatAt('Writing…')
  await expect.element(slideoutInput()).toHaveFocus()
  await userEvent.keyboard('{Escape}')
  await expect.element(slideout()).not.toBeInTheDocument()

  expect(main.sent.map(command => command.type)).not.toContain('reply.stop')
})

function bottomChatButtonOf(replyText: string) {
  return nodeOf(replyText)
    .getByRole('button', {name: 'Open in Chat mode'})
    .last()
}

function chatTurnIds() {
  return [...slideout().element().querySelectorAll('[data-chat-turn]')].map(
    turn => turn.getAttribute('data-chat-turn')
  )
}

it('opens a Reply in the slideout from the bottom of its card, long or short, with a Fork pill or not, with Limit Turn height off, and keeps the header’s button', async () => {
  const saved = forkedTree()

  saved.replies = saved.replies.map(one =>
    one.id === uuid(11)
      ? {...one, content: [{type: 'text', text: `Reply one\n\n${longReply}`}]}
      : one
  )

  await renderCanvas({...saved, settings: {limitTurnHeight: false}})
  await expect.element(page.getByText('Reply five')).toBeVisible()

  expect(bottomChatButtonOf('Reply one').element().closest('header')).toBe(null)
  await bottomChatButtonOf('Reply one').click()
  await expect.poll(chatTurnIds).toEqual([uuid(1), uuid(11)])

  await bottomChatButtonOf('Reply four').click()
  await expect
    .poll(chatTurnIds)
    .toEqual([uuid(1), uuid(11), uuid(2), uuid(12), uuid(4), uuid(14)])

  expect(chatButtonOf('Reply one').element().closest('header')).not.toBeNull()
  expect(
    nodeOf('Prompt two')
      .getByRole('button', {name: 'Open in Chat mode'})
      .query()
  ).toBeNull()
})

it('stops a streaming Reply off the Active Thread from its card’s bottom row, which keeps its height as Stop goes', async () => {
  const saved = forkedTree()

  saved.replies = saved.replies.map(one =>
    one.id === uuid(13) ? {...one, status: 'streaming', content: []} : one
  )

  const {main} = await renderCanvas(saved)
  await expect.element(page.getByText('Prompt five')).toBeVisible()

  // In layout pixels: the canvas may still be zooming to fit.
  const card = document.querySelector<HTMLElement>(`[data-turn="${uuid(13)}"]`)

  if (!card) throw new Error('Reply three has no card')

  const stop = nodeOf('Writing…').getByRole('button', {name: 'Stop'})

  await expect.element(stop).toBeVisible()
  expect(stop.element().parentElement).toBe(
    bottomChatButtonOf('Writing…').element().parentElement
  )
  const height = card.offsetHeight

  await stop.click()

  expect(main.sent.filter(command => command.type === 'reply.stop')).toEqual([
    {type: 'reply.stop', treeId, replyId: uuid(13)},
  ])

  finishStopped(main, uuid(13))
  await expect.element(canvas().getByText('Stopped')).toBeVisible()
  expect(
    nodeOf('Stopped').getByRole('button', {name: /Stop/}).query()
  ).toBeNull()
  expect(card.offsetHeight).toBe(height)
})

it('swaps Send for Stop in the slideout’s Input while its Reply streams, keeping focus and the draft, with Stopping… and a refusal shown', async () => {
  const {main} = await renderCanvas(endingIn('streaming', ''))
  await expect.element(page.getByText('Writing…')).toBeVisible()

  await openChatAt('Writing…')
  await slideoutInput().fill('And then?')
  expect(slideout().getByRole('button', {name: 'Send'}).query()).toBeNull()

  main.stops.refusal = 'Claude is not running.'
  await slideout().getByRole('button', {name: 'Stop'}).click()
  await expect
    .element(slideout().getByText('Claude is not running.'))
    .toBeVisible()
  await expect.element(slideoutInput()).toHaveFocus()

  main.stops.refusal = null
  await slideout().getByRole('button', {name: 'Stop'}).click()
  await expect
    .element(slideout().getByRole('button', {name: 'Stopping…'}))
    .toBeDisabled()
  expect(slideout().getByText('Claude is not running.').query()).toBeNull()
  expect(main.sent.filter(command => command.type === 'reply.stop')).toEqual([
    {type: 'reply.stop', treeId, replyId: uuid(12)},
    {type: 'reply.stop', treeId, replyId: uuid(12)},
  ])

  finishStopped(main, uuid(12))
  await expect
    .element(slideout().getByRole('button', {name: 'Send'}))
    .toBeEnabled()
  expect(slideout().getByRole('button', {name: /Stop/}).query()).toBeNull()
  await expect.element(slideoutInput()).toHaveValue('And then?')
  await expect.element(slideoutInput()).toHaveFocus()
})

async function pressStop(stop: Locator) {
  await expect.element(stop).toBeVisible()
  const button = stop.element()

  if (!(button instanceof HTMLElement)) throw new Error('Stop is not a button')

  button.focus()
  await userEvent.keyboard('{Enter}')
}

it('keeps focus on a card’s Stop pressed from the keyboard through Stopping…, then hands it to the card’s slideout button', async () => {
  const {main} = await renderCanvas(endingIn('streaming', ''))

  await expect.element(page.getByText('Writing…')).toBeVisible()
  await pressStop(nodeOf('Writing…').getByRole('button', {name: 'Stop'}))
  await expect
    .element(nodeOf('Writing…').getByRole('button', {name: 'Stopping…'}))
    .toHaveFocus()

  finishStopped(main, uuid(12))
  await expect.element(canvas().getByText('Stopped')).toBeVisible()
  await expect.element(bottomChatButtonOf('Stopped')).toHaveFocus()
})

it('keeps focus on the slideout’s Stop pressed from the keyboard through Stopping…, then hands it to the Input', async () => {
  const {main} = await renderCanvas(endingIn('streaming', ''))

  await expect.element(page.getByText('Writing…')).toBeVisible()
  await openChatAt('Writing…')
  await pressStop(slideout().getByRole('button', {name: 'Stop'}))
  await expect
    .element(slideout().getByRole('button', {name: 'Stopping…'}))
    .toHaveFocus()

  finishStopped(main, uuid(12))
  await expect.element(slideoutInput()).toHaveFocus()
})

it('hands focus from the Limit card’s Stop pressed from the keyboard to its Model picker once the Reply ends', async () => {
  const saved = endingIn('streaming', '')

  saved.usage = {
    claude: {
      windows: [
        {
          id: 'five_hour',
          minutes: 300,
          model: null,
          usedPercent: 100,
          resetsAt: new Date(Date.now() + 60 * 60_000).toISOString(),
        },
      ],
      onCredits: false,
      readable: true,
      updatedAt: new Date().toISOString(),
    },
    chatgpt: null,
  }

  const {main} = await renderCanvas(saved)

  await expect.element(page.getByText('Writing…')).toBeVisible()
  await openChatAt('Writing…')
  await expect
    .element(slideout().getByText(/^Claude’s 5-hour limit is reached\./u))
    .toBeVisible()
  await pressStop(slideout().getByRole('button', {name: 'Stop'}))

  finishStopped(main, uuid(12))
  await expect
    .element(slideout().getByRole('combobox', {name: 'Model'}))
    .toHaveFocus()
})

it('keeps the slideout on the newest text of a streaming Reply until the user scrolls up', async () => {
  const {main} = await renderCanvas(endingIn('streaming', ''))
  await expect.element(page.getByText('Writing…')).toBeVisible()

  await openChatAt('Writing…')
  await expect.element(slideout().getByText('Writing…')).toBeVisible()

  const scroller = slideout().element().querySelector('.overflow-y-auto')

  if (!scroller) throw new Error('The slideout does not scroll')

  const ids = {treeId, replyId: uuid(12)}

  main.publish({...ids, type: 'RUN_STARTED'})
  main.publish({
    ...ids,
    type: 'TEXT_DELTA',
    delta: longReply,
  })
  await expect.element(slideout().getByText('Line 40')).toBeVisible()
  await expect.poll(() => scroller.scrollTop).toBeGreaterThan(0)
  expect(
    scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
  ).toBeLessThan(1)

  await new Promise(resolve => {
    scroller.addEventListener('scroll', resolve, {once: true})
    scroller.scrollTop = 0
  })

  main.publish({...ids, type: 'TEXT_DELTA', delta: '\n\nThe last line'})
  await expect
    .element(slideout().getByText('The last line'))
    .toBeInTheDocument()
  // Resize observers run after a frame's animation callbacks.
  await new Promise(requestAnimationFrame)
  await new Promise(requestAnimationFrame)
  expect(scroller.scrollTop).toBe(0)
})

function bottomOf(element: Element) {
  return element.getBoundingClientRect().bottom
}

async function wheelGesture(deltaY: number) {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  onTestFinished(() => {
    vi.useRealTimers()
  })
  await wheel(deltaY)
  vi.runOnlyPendingTimers()
  vi.useRealTimers()
}

it('keeps a streaming Reply’s bottom on the canvas as it grows, until the user scrolls up and again once they scroll back', async () => {
  const {main} = await renderCanvas({
    ...linearTree(),
    settings: {limitTurnHeight: false},
  })

  await expect.element(page.getByText('Reply two')).toBeVisible()
  await settledViewport()

  await sendInto('Reply two', 'And then?')
  await expect.element(canvas().getByText('Writing…')).toBeVisible()
  const replyId = main.replies.at(-1)?.id

  if (replyId === undefined) throw new Error('No Reply was started')

  const ids = {treeId, replyId}
  const pane = canvas().element()

  main.publish({...ids, type: 'RUN_STARTED'})
  main.publish({
    ...ids,
    type: 'TEXT_DELTA',
    delta: longReply,
  })
  await expect.element(canvas().getByText('Line 40')).toBeInTheDocument()
  const streaming = nodeOf('Line 40').element()
  await settledViewport()
  expect(bottomOf(streaming)).toBeLessThanOrEqual(bottomOf(pane))
  expect(streaming.getBoundingClientRect().top).toBeLessThan(0)

  // Faked so d3-zoom’s wheel-idle timer can’t end the gesture while the test waits.
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  onTestFinished(() => {
    vi.useRealTimers()
  })
  wheelOnce(-300)
  await reactCaughtUp()
  const scrolled = viewport()

  main.publish({...ids, type: 'TEXT_DELTA', delta: '\n\nA line mid-scroll'})
  await everyFrameUntil(
    () => canvas().getByText('A line mid-scroll').query() !== null
  )
  await new Promise(requestAnimationFrame)
  await reactCaughtUp()
  expect(viewport()).toBe(scrolled)
  vi.runOnlyPendingTimers()
  vi.useRealTimers()

  main.publish({...ids, type: 'TEXT_DELTA', delta: '\n\nThe last line'})
  await expect.element(canvas().getByText('The last line')).toBeInTheDocument()
  await new Promise(requestAnimationFrame)
  await new Promise(requestAnimationFrame)
  expect(viewport()).toBe(scrolled)

  await wheelGesture(500)
  expect(bottomOf(streaming)).toBeLessThanOrEqual(bottomOf(pane))

  main.publish({...ids, type: 'TEXT_DELTA', delta: `\n\n${longReply}`})
  await expect
    .poll(() => canvas().getByText('Line 40', {exact: true}).elements())
    .toHaveLength(2)
  await expect
    .poll(() => bottomOf(streaming))
    .toBeLessThanOrEqual(bottomOf(pane))
})

it('lets a streaming Reply go when Show more, pressed from the keyboard, lets out the text being read above it', async () => {
  clock = 0

  const {main} = await renderCanvas({
    prompts: [prompt(1, null, 'Prompt one')],
    replies: [reply(11, 1, longReply)],
  })

  await expect.element(page.getByText('Line 40')).toBeInTheDocument()
  await settledViewport()

  await sendInto('Line 40', 'And then?')
  await expect.element(canvas().getByText('Writing…')).toBeVisible()
  await settledViewport()
  const replyId = main.replies.at(-1)?.id

  if (replyId === undefined) throw new Error('No Reply was started')

  const ids = {treeId, replyId}
  main.publish({...ids, type: 'RUN_STARTED'})

  const box = canvas()
    .getByText('Line 12', {exact: true})
    .element()
    .closest('.overflow-y-auto')

  if (!box) throw new Error('Line 12 is not in capped text')

  box.scrollTop = 150
  const before = lineTop('Line 12')

  // A pointer press on the canvas lets the Reply go before the click lands.
  canvas().getByRole('button', {name: 'Show more'}).element().focus()
  await userEvent.keyboard('{Enter}')
  await expect
    .element(canvas().getByRole('button', {name: 'Show less'}))
    .toBeVisible()
  await settledViewport()
  expect(lineTop('Line 12')).toBeCloseTo(before, 0)

  main.publish({
    ...ids,
    type: 'TEXT_DELTA',
    delta: longReply.replaceAll('Line', 'Streamed'),
  })
  await expect.element(canvas().getByText('Streamed 40')).toBeInTheDocument()
  await new Promise(requestAnimationFrame)
  await new Promise(requestAnimationFrame)
  expect(lineTop('Line 12')).toBeCloseTo(before, 0)
})

function deleteButtonOf(promptText: string) {
  return nodeOf(promptText).getByRole('button', {
    name: 'Delete this Prompt and everything below it',
  })
}

function opacityOf(locator: ReturnType<typeof deleteButtonOf>) {
  const shown = locator.element().closest('[data-delete]')

  return shown ? getComputedStyle(shown).opacity : null
}

it('shows a Prompt’s delete control only while the pointer is over it, in both orientations', async () => {
  await renderCanvas(forkedTree())
  await expect.element(page.getByText('Reply five')).toBeVisible()
  await hoverAway()

  await expect.poll(() => opacityOf(deleteButtonOf('Prompt two'))).toBe('0')
  await page.getByText('Prompt two').hover()
  await expect.poll(() => opacityOf(deleteButtonOf('Prompt two'))).toBe('1')
  await hoverAway()
  await expect.poll(() => opacityOf(deleteButtonOf('Prompt two'))).toBe('0')

  await page.getByRole('button', {name: 'Horizontal'}).click()
  await expect
    .poll(() => document.querySelectorAll('.react-flow__node-exchange').length)
    .toBe(5)
  await hoverAway()
  await expect.poll(() => opacityOf(deleteButtonOf('Prompt two'))).toBe('0')
  await page.getByText('Prompt two').hover()
  await expect.poll(() => opacityOf(deleteButtonOf('Prompt two'))).toBe('1')
  await page.getByText('Reply two').hover()
  await expect.poll(() => opacityOf(deleteButtonOf('Prompt two'))).toBe('0')
})

async function armDelete(promptText: string) {
  await page.getByText(promptText).hover()
  await deleteButtonOf(promptText).click()
}

function confirmation() {
  return page.getByRole('alertdialog')
}

it('asks in a dialog to delete the Prompt with every Turn below it, and cancels by Cancel or Esc', async () => {
  const {main} = await renderCanvas(forkedTree())
  await expect.element(page.getByText('Reply five')).toBeVisible()

  await armDelete('Prompt two')
  await expect
    .element(page.getByRole('alertdialog', {name: 'Delete 6 Turns?'}))
    .toBeVisible()
  await confirmation().getByRole('button', {name: 'Cancel'}).click()
  await expect.element(confirmation()).not.toBeInTheDocument()

  await armDelete('Prompt three')
  await expect
    .element(page.getByRole('alertdialog', {name: 'Delete 2 Turns?'}))
    .toBeVisible()
  await userEvent.keyboard('{Escape}')
  await expect.element(confirmation()).not.toBeInTheDocument()

  expect(main.sent.some(command => command.type === 'prompt.delete')).toBe(
    false
  )
})

it('deletes the Prompt and every Turn below it once confirmed, before the Turns are fetched again', async () => {
  const {main} = await renderCanvas(forkedTree())
  await expect.element(page.getByText('Reply five')).toBeVisible()
  main.turnsLoads.held = new Promise(() => {})

  await armDelete('Prompt two')
  await confirmation().getByRole('button', {name: 'Delete'}).click()

  await expect.element(page.getByText('Prompt two')).not.toBeInTheDocument()
  expect(main.sent.filter(command => command.type === 'prompt.delete')).toEqual(
    [{type: 'prompt.delete', treeId, promptId: uuid(2)}]
  )

  for (const gone of ['Reply two', 'Prompt four', 'Reply five']) {
    expect(page.getByText(gone).query()).toBeNull()
  }

  await expect.poll(nodeCount).toBe(4)
  await expect.element(page.getByText('Reply three')).toBeVisible()
})

it('shows main’s refusal in the confirmation and keeps every Turn', async () => {
  const {main} = await renderCanvas(forkedTree())
  await expect.element(page.getByText('Reply five')).toBeVisible()
  main.deletes.refusal = 'A Reply below is still being written'

  await armDelete('Prompt two')
  await confirmation().getByRole('button', {name: 'Delete'}).click()

  await expect
    .element(confirmation().getByRole('alert'))
    .toHaveTextContent('A Reply below is still being written')
  await expect
    .element(page.getByRole('alertdialog', {name: 'Delete 6 Turns?'}))
    .toBeVisible()
  expect(nodeCount()).toBe(10)
})

it('says in the confirmation what deleting the Prompt frees', async () => {
  const {main} = await renderCanvas(forkedTree())
  await expect.element(page.getByText('Reply five')).toBeVisible()

  await armDelete('Prompt two')

  await expect
    .element(confirmation().getByText('Deleting frees up to 3 MiB.'))
    .toBeVisible()
  expect(
    main.sent.filter(command => command.type === 'storage.figure')
  ).toEqual([
    {
      type: 'storage.figure',
      target: {kind: 'prompt', treeId, promptId: uuid(2)},
    },
  ])
})

it('deletes the Prompt while main is still adding up what that frees', async () => {
  const {main} = await renderCanvas(forkedTree())
  await expect.element(page.getByText('Reply five')).toBeVisible()
  main.figures.held = new Promise(() => {})

  await armDelete('Prompt two')
  await expect.element(confirmation()).toBeVisible()
  expect(
    confirmation()
      .getByText(/Deleting frees/u)
      .query()
  ).toBeNull()
  await confirmation().getByRole('button', {name: 'Delete'}).click()

  await expect.element(page.getByText('Prompt two')).not.toBeInTheDocument()
})

function deleteTreeButton() {
  return nodeOf('Prompt one').getByRole('button', {name: 'Delete this Tree'})
}

const TREE_DELETED =
  'This Tree will be permanently deleted. This can’t be undone.'

it('says the linked folder stays when deleting a Tree with one from its root Prompt', async () => {
  await renderCanvas(forkedTree(), {
    path: '/Users/sam/Documents/notes',
    replyId: null,
    sync: false,
    syncFailure: null,
  })
  await expect.element(page.getByText('Reply five')).toBeVisible()

  await page.getByText('Prompt one').hover()
  await deleteTreeButton().click()

  await expect
    .element(page.getByRole('alertdialog', {name: 'Delete Tree?'}))
    .toHaveAccessibleDescription(
      `${TREE_DELETED} The linked folder stays where it is, untouched.`
    )
})

it('asks to delete the whole Tree from its root Prompt, naming no folder when none is linked, and deletes the Tree rather than the Prompt once confirmed', async () => {
  const {main} = await renderCanvas(forkedTree())
  await expect.element(page.getByText('Reply five')).toBeVisible()

  await page.getByText('Prompt one').hover()
  await deleteTreeButton().click()
  await expect
    .element(page.getByRole('alertdialog', {name: 'Delete Tree?'}))
    .toHaveAccessibleDescription(TREE_DELETED)

  await confirmation().getByRole('button', {name: 'Delete'}).click()

  await expect
    .poll(() => main.sent.filter(command => command.type === 'trees.delete'))
    .toEqual([{type: 'trees.delete', treeIds: [treeId]}])
  expect(main.sent.some(command => command.type === 'prompt.delete')).toBe(
    false
  )
})

it('shows main’s refusal to delete the Tree in the root Prompt’s confirmation', async () => {
  const {main} = await renderCanvas(forkedTree())
  await expect.element(page.getByText('Reply five')).toBeVisible()
  main.deletes.refusal = 'A Reply is still being written'

  await page.getByText('Prompt one').hover()
  await deleteTreeButton().click()
  await confirmation().getByRole('button', {name: 'Delete'}).click()

  await expect
    .element(confirmation().getByRole('alert'))
    .toHaveTextContent('A Reply is still being written')
})

async function deleteFrom(promptText: string) {
  await armDelete(promptText)
  await confirmation().getByRole('button', {name: 'Delete'}).click()
  await expect.element(page.getByText(promptText)).not.toBeInTheDocument()
}

it('keeps the Reply a deleted Prompt answered where it is on screen, in both orientations', async () => {
  await renderCanvas(forkedTree())
  await expect.element(page.getByText('Reply five')).toBeVisible()
  await settledViewport()
  const before = rect('Reply two')

  await deleteFrom('Prompt four')
  await settledViewport()
  expect(rect('Reply two').left).toBeCloseTo(before.left, 0)
  expect(rect('Reply two').top).toBeCloseTo(before.top, 0)

  await page.getByRole('button', {name: 'Horizontal'}).click()
  await expect
    .poll(() => document.querySelectorAll('.react-flow__node-exchange').length)
    .toBe(4)
  await expect
    .poll(() => document.querySelector('.canvas-switching'))
    .toBeNull()
  await settledViewport()
  const card = rect('Reply one')

  await deleteFrom('Prompt three')
  await settledViewport()
  expect(rect('Reply one').left).toBeCloseTo(card.left, 0)
  expect(rect('Reply one').top).toBeCloseTo(card.top, 0)
})

it('keeps a card put once it stops being a Fork and its pill goes, beside a taller Branch', async () => {
  const saved = forkedTree()

  saved.replies = saved.replies.map(one =>
    one.id === uuid(14)
      ? {
          ...one,
          content: [{type: 'text', text: 'Reply four\n\nand on\n\nand on'}],
        }
      : one
  )

  await renderCanvas({...saved, settings: {canvasOrientation: 'horizontal'}})
  await expect.element(page.getByText('Reply five')).toBeVisible()
  await settledViewport()
  const before = rect('Reply two')

  await deleteFrom('Prompt five')
  await expect
    .element(nodeOf('Reply two').getByRole('button', {name: /Branches/}))
    .not.toBeInTheDocument()
  await settledViewport()
  expect(rect('Reply two').left).toBeCloseTo(before.left, 0)
  expect(rect('Reply two').top).toBeCloseTo(before.top, 0)
})

it('offers no delete on a Prompt above a streaming Reply, and cancels another Prompt’s delete with Esc rather than stopping that Reply', async () => {
  const saved = forkedTree()

  saved.replies = saved.replies.map(one =>
    one.id === uuid(15) ? {...one, status: 'streaming', content: []} : one
  )

  const {main} = await renderCanvas(saved)
  await expect.element(page.getByText('Prompt five')).toBeVisible()
  expect(deleteButtonOf('Prompt five').query()).toBeNull()

  await armDelete('Prompt three')
  await expect
    .element(page.getByRole('alertdialog', {name: 'Delete 2 Turns?'}))
    .toBeVisible()
  await userEvent.keyboard('{Escape}')
  await expect.element(confirmation()).not.toBeInTheDocument()

  expect(main.sent.some(command => command.type === 'reply.stop')).toBe(false)
})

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

function turnBox(inside: Locator) {
  const box = inside.element().closest('[data-turn]')

  if (!box) throw new Error('Not inside a Turn')

  return page.elementLocator(box)
}

function copyIn(turnText: string, name = 'Copy') {
  return turnBox(canvas().getByText(turnText)).getByRole('button', {
    name,
    exact: true,
  })
}

function opacitiesOfCopy(turnText: string) {
  return copyIn(turnText)
    .elements()
    .map(icon => getComputedStyle(icon).opacity)
}

function treeWithToolCall(): Saved {
  clock = 0

  return {
    prompts: [prompt(1, null, '  Line one\n\n  Line two  ')],
    replies: [
      {
        ...reply(11, 1, ''),
        content: [
          {type: 'text', text: 'First part'},
          {
            type: 'tool-call',
            toolCallId: 'call-1',
            toolName: 'read_file',
            args: '{}',
            result: {content: 'file body', isError: false},
          },
          {type: 'text', text: '```js\nconst a = 1\n```'},
        ],
      },
    ],
  }
}

it('copies a Prompt’s text exactly as sent and a Reply’s text without its tool calls from the icon at the Reply’s top or bottom, each icon turning to Copied and back', async () => {
  const written = fakeClipboard()
  await renderCanvas(treeWithToolCall())
  await expect.element(page.getByText('First part')).toBeVisible()

  await canvas().getByText('Line one Line two').hover()
  await copyIn('Line one Line two').click()
  await expect
    .element(copyIn('Line one Line two', 'Copied'))
    .toBeInTheDocument()

  await canvas().getByText('First part').hover()
  await copyIn('First part').first().click()
  await expect.element(copyIn('First part', 'Copied')).toBeInTheDocument()
  await copyIn('First part').click()
  await expect.element(copyIn('First part').nth(1)).toBeInTheDocument()

  await expect
    .poll(() => written)
    .toEqual([
      '  Line one\n\n  Line two  ',
      'First part\n\n```js\nconst a = 1\n```',
      'First part\n\n```js\nconst a = 1\n```',
    ])
})

it('opens Summarize up to here… and Export Thread… for a Reply from its ⋯ menu, on the canvas and in the chat, and gives a failed Reply no menu', async () => {
  const saved = forkedTree()

  saved.replies = saved.replies.map(one =>
    one.id === uuid(15) ? {...one, status: 'failed'} : one
  )

  const {main} = await renderCanvas(saved)
  await expect.element(page.getByText('Reply four')).toBeVisible()
  expect(
    canvas().getByRole('button', {name: 'Reply actions'}).elements()
  ).toHaveLength(4)

  await copyIn('Reply two', 'Reply actions').click()
  await expect
    .poll(() =>
      page
        .getByRole('menuitem')
        .elements()
        .map(item => item.textContent)
    )
    .toEqual(['Summarize up to here…', 'Export Thread…'])
  await page.getByRole('menuitem', {name: 'Export Thread…'}).click()

  await expect
    .element(page.getByRole('dialog', {name: 'Export Thread'}))
    .toBeVisible()
  expect(
    main.sent.filter(command => command.type === 'export.preview')
  ).toEqual([
    {
      type: 'export.preview',
      treeId,
      format: {kind: 'thread', replyId: uuid(12)},
      includeSystemPrompt: false,
    },
  ])
  await userEvent.keyboard('{Escape}')

  await copyIn('Reply two', 'Reply actions').click()
  await page.getByRole('menuitem', {name: 'Summarize up to here…'}).click()
  await expect
    .element(page.getByRole('dialog', {name: 'Summarize up to here'}))
    .toBeVisible()
  await userEvent.keyboard('{Escape}')

  await openChatAt('Reply four')
  await slideout().getByRole('button', {name: 'Reply actions'}).last().click()
  await page.getByRole('menuitem', {name: 'Export Thread…'}).click()

  await expect
    .element(page.getByRole('dialog', {name: 'Export Thread'}))
    .toBeVisible()
  expect(
    main.sent.findLast(command => command.type === 'export.preview')
  ).toMatchObject({format: {kind: 'thread', replyId: uuid(14)}})
  await userEvent.keyboard('{Escape}')

  await slideout().getByRole('button', {name: 'Reply actions'}).last().click()
  await page.getByRole('menuitem', {name: 'Summarize up to here…'}).click()

  await expect
    .element(page.getByRole('dialog', {name: 'Summarize up to here'}))
    .toBeVisible()
  expect(main.sent.filter(command => command.type === 'summary.plan')).toEqual([
    {
      type: 'summary.plan',
      treeId,
      target: {kind: 'thread', replyId: uuid(12)},
      model: null,
    },
    {
      type: 'summary.plan',
      treeId,
      target: {kind: 'thread', replyId: uuid(14)},
      model: null,
    },
  ])
})

function summarizeDialog() {
  return page.getByRole('dialog', {name: 'Summarize up to here'})
}

const RE_READ =
  'Summarizing will re-read ~30k tokens of this conversation (uses more of your limit).'

async function summarizeUpTo(replyText: string) {
  await copyIn(replyText, 'Reply actions').click()
  await page.getByRole('menuitem', {name: 'Summarize up to here…'}).click()
  await expect
    .element(summarizeDialog().getByText('Reads ~30.0k tokens.'))
    .toBeVisible()
}

async function pickSwift() {
  await summarizeDialog().getByRole('combobox', {name: 'Model'}).click()
  await page.getByRole('option', {name: 'Swift'}).click()
}

it('warns a Thread summary on a Model that can’t fork the Reply’s session will re-read it, and titles the panel with the Reply’s Prompt', async () => {
  const {main} = await renderCanvas(forkedTree())
  await expect.element(page.getByText('Reply two')).toBeVisible()
  await summarizeUpTo('Reply two')
  expect(summarizeDialog().getByRole('note').query()).toBeNull()

  await pickSwift()

  await expect
    .element(summarizeDialog().getByRole('note'))
    .toHaveTextContent(RE_READ)
  await summarizeDialog().getByRole('button', {name: 'Summarize'}).click()

  const panel = page.getByRole('region', {name: 'Summary up to “Prompt two”'})
  await expect.element(panel.getByText('Swift', {exact: true})).toBeVisible()
  expect(main.sent.filter(command => command.type === 'summary.start')).toEqual(
    [
      {
        type: 'summary.start',
        summaryId: expect.any(String),
        treeId,
        target: {kind: 'thread', replyId: uuid(12)},
        model: {provider: 'claude', model: 'swift'},
      },
    ]
  )
})

it('leaves the re-read note off a Thread summary with the Setting off', async () => {
  await renderCanvas({...forkedTree(), settings: {reReadNote: false}})
  await expect.element(page.getByText('Reply two')).toBeVisible()
  await summarizeUpTo('Reply two')

  await pickSwift()
  await expect
    .element(summarizeDialog().getByText('Reads ~30.0k tokens.'))
    .toBeVisible()

  expect(summarizeDialog().getByRole('note').query()).toBeNull()
})

it('stops a running Summary with Esc rather than the streaming Reply, on the canvas and in the slideout, which stays open', async () => {
  const {main} = await renderCanvas(endingIn('streaming', ''))
  await expect.element(page.getByText('Writing…')).toBeVisible()
  await summarizeUpTo('Reply one')
  await summarizeDialog().getByRole('button', {name: 'Summarize'}).click()
  await expect.element(summarizeDialog()).not.toBeInTheDocument()

  await page.getByRole('button', {name: 'Zoom in'}).click()
  await userEvent.keyboard('{Escape}')

  await openChatAt('Writing…')
  await expect.element(slideoutInput()).toHaveFocus()
  await userEvent.keyboard('{Escape}')

  const started = main.sent.find(command => command.type === 'summary.start')
  const summaryId = started?.type === 'summary.start' && started.summaryId

  expect(main.sent.filter(command => command.type === 'summary.stop')).toEqual([
    {type: 'summary.stop', summaryId},
    {type: 'summary.stop', summaryId},
  ])
  expect(main.sent.map(command => command.type)).not.toContain('reply.stop')
  expect(slideout().element()).toHaveAttribute('data-open')
})

it('shows a Prompt’s copy icon only while the pointer is over it, and a Reply’s always, in both orientations', async () => {
  await renderCanvas(forkedTree())
  await expect.element(page.getByText('Reply five')).toBeVisible()

  for (const orientation of ['Vertical', 'Horizontal']) {
    await page.getByRole('button', {name: orientation}).click()
    await hoverAway()
    await expect.poll(() => opacitiesOfCopy('Prompt two')).toEqual(['0'])
    expect(opacitiesOfCopy('Reply two')).toEqual(['1', '1'])

    await canvas().getByText('Prompt two').hover()
    await expect.poll(() => opacitiesOfCopy('Prompt two')).toEqual(['1'])

    await canvas().getByText('Reply two').hover()
    await expect.poll(() => opacitiesOfCopy('Prompt two')).toEqual(['0'])
  }
})

it('offers no copy icon on a streaming Reply, and once it stops copies the text it got', async () => {
  const written = fakeClipboard()
  const {main} = await renderCanvas(endingIn('streaming', ''))
  const ids = {treeId, replyId: uuid(12)}
  await expect.element(page.getByText('Writing…')).toBeVisible()

  main.publish({...ids, type: 'RUN_STARTED'})
  main.publish({...ids, type: 'TEXT_DELTA', delta: 'So far'})
  await expect.element(canvas().getByText('So far')).toBeVisible()
  expect(copyIn('So far').query()).toBeNull()

  finishStopped(main, uuid(12))
  await expect.element(canvas().getByText('Stopped')).toBeVisible()
  await canvas().getByText('So far').hover()
  await copyIn('So far').first().click()

  await expect.poll(() => written).toEqual(['So far'])
})

function chatCopiesIn(turnText: string) {
  const turn = slideout()
    .getByText(turnText)
    .element()
    .closest('[data-chat-turn]')

  if (!turn) throw new Error(`${turnText} is not in the slideout`)

  return page
    .elementLocator(turn)
    .getByRole('button', {name: 'Copy', exact: true})
}

function chatOpacitiesOfCopy(turnText: string) {
  return chatCopiesIn(turnText)
    .elements()
    .map(icon => getComputedStyle(icon).opacity)
}

it('copies a Prompt in the slideout from one icon shown while the pointer is over it, and a Reply from icons at its top and bottom always shown', async () => {
  const written = fakeClipboard()
  await renderCanvas(forkedTree())
  await expect.element(page.getByText('Reply five')).toBeVisible()
  await openChatAt('Reply two')
  await expect.element(slideout()).toBeVisible()

  await slideoutInput().hover()
  await expect.poll(() => chatOpacitiesOfCopy('Prompt two')).toEqual(['0'])
  expect(chatOpacitiesOfCopy('Reply two')).toEqual(['1', '1'])

  await slideout().getByText('Prompt two').hover()
  await expect.poll(() => chatOpacitiesOfCopy('Prompt two')).toEqual(['1'])
  await chatCopiesIn('Prompt two').click()

  await chatCopiesIn('Reply two').first().click()
  await chatCopiesIn('Reply two').last().click()

  await expect
    .poll(() => written)
    .toEqual(['Prompt two', 'Reply two', 'Reply two'])
})

function subagentStarted(replyN: number, subagentId: string): AppEvent {
  return {
    treeId,
    replyId: uuid(replyN),
    type: 'SUBAGENT_STARTED',
    subagentId,
    task: `Look ${subagentId}`,
    model: null,
  }
}

it('counts a streaming Reply’s Subagents and those running, then shows a chip once it finishes that opens chat mode at that Reply with its Subagents block open', async () => {
  clock = 0

  const {main} = await renderCanvas({
    prompts: [prompt(1, null, 'Prompt one'), prompt(2, 11, 'Prompt two')],
    replies: [
      reply(11, 1, 'Reply one'),
      {...reply(12, 2, ''), status: 'streaming', content: []},
    ],
  })

  await expect.element(page.getByText('Prompt two')).toBeVisible()

  main.publish({
    treeId,
    replyId: uuid(12),
    type: 'TEXT_DELTA',
    delta: 'Reply two',
  })
  main.publish(subagentStarted(12, 's1'))
  main.publish(subagentStarted(12, 's2'))
  main.publish(subagentStarted(12, 's3'))
  main.publish({
    treeId,
    replyId: uuid(12),
    type: 'SUBAGENT_FINISHED',
    subagentId: 's1',
    status: 'complete',
    result: 'Found it.',
  })

  await expect.element(page.getByText('Reply two')).toBeVisible()
  await expect
    .element(nodeOf('Reply two').getByText('3 subagents · 2 running'))
    .toBeVisible()
  expect(
    nodeOf('Reply two').getByRole('button', {name: 'Subagents'}).query()
  ).toBeNull()

  main.publish({
    treeId,
    replyId: uuid(12),
    type: 'RUN_FINISHED',
    status: 'complete',
  })

  const finished = nodeOf('Reply two').getByRole('button', {
    name: '3 subagents',
  })

  await expect.element(finished).toBeVisible()
  await finished.click()

  await expect.element(slideout()).toBeVisible()
  await expect
    .element(slideout().getByRole('button', {name: 'Subagents'}))
    .toHaveAttribute('aria-expanded', 'true')
  await expect
    .element(slideout().getByRole('button', {name: 'Look s1 done'}))
    .toBeVisible()
})

it('shows a finished Reply’s one Subagent as a chip on its Exchange card', async () => {
  clock = 0

  await renderCanvas({
    prompts: [prompt(1, null, 'Prompt one')],
    replies: [
      {
        ...reply(11, 1, 'Reply one'),
        subagents: [
          {
            id: 's1',
            parentId: null,
            toolCallId: null,
            task: 'Look',
            model: null,
            status: 'complete',
            tokens: null,
            result: null,
          },
        ],
      },
    ],
    settings: {canvasOrientation: 'horizontal'},
  })

  await expect.element(page.getByText('Reply one')).toBeVisible()
  await expect
    .element(nodeOf('Reply one').getByRole('button', {name: '1 subagent'}))
    .toBeVisible()
})

const {hasBeenCalled, rendersDuring} = await vi.hoisted(
  async () => import('#modules/test-renders/main')
)

type TurnOf = (props: Rendered['props']) => string | null | undefined

/** So a renamed component fails here, not passes as one that never renders. */
function assertKnown(name: string) {
  if (!hasBeenCalled(name)) {
    throw new Error(`React never called a component named ${name}.`)
  }
}

/** Whether the canvas itself was rendered, and which Turns' parts were. */
async function turnsRenderedBy(act: () => Promise<void>) {
  const renders = await rendersDuring(async () => {
    await act()
    await new Promise(requestAnimationFrame)
    await reactCaughtUp()
  })

  function turns(idOf: Record<string, TurnOf>) {
    Object.keys(idOf).forEach(assertKnown)

    const found = renders.flatMap(({name, props}) => {
      const id = idOf[name]?.(props)

      return id === undefined ? [] : [id]
    })

    return [...new Set(found)]
  }

  assertKnown('TreeCanvas')

  return {
    canvas: renders.some(({name}) => name === 'TreeCanvas'),
    boxes: turns({NodeWrapper: ({id}) => id, ReplyNode: ({id}) => id}),
    content: turns({ReplyView: ({reply: shown}) => shown?.id}),
    inputs: turns({
      ReplyInput: ({reply: above}) => above?.id,
      PromptInput: ({parentReplyId}) => parentReplyId,
    }),
  }
}

async function renderStreaming(settings: Partial<Settings> = {}) {
  const tree = forkedTree()
  const newest = tree.replies.at(-1)

  if (newest) newest.status = 'streaming'

  const {main} = await renderCanvas({...tree, settings})

  await expect.element(page.getByText('Reply four')).toBeVisible()

  function write(delta: string) {
    main.publish({treeId, replyId: uuid(15), type: 'TEXT_DELTA', delta})
  }

  write('Streamed')
  await expect.element(canvas().getByText('Streamed')).toBeVisible()
  await hoverAway()
  await settledViewport()

  return write
}

describe('what React renders', () => {
  it('renders only the Input typed in, and no Reply’s content', async () => {
    await renderCanvas(forkedTree())
    await expect.element(page.getByText('Reply five')).toBeVisible()
    await inputUnder('Reply three').fill('A')
    await hoverAway()
    await settledViewport()

    const rendered = await turnsRenderedBy(async () => {
      await userEvent.keyboard(' thought')
    })

    await expect.element(inputUnder('Reply three')).toHaveValue('A thought')
    expect(rendered).toEqual({
      canvas: false,
      boxes: [],
      content: [],
      inputs: [uuid(13)],
    })
  })

  it('renders only the content of the Reply being written for a streamed word', async () => {
    const write = await renderStreaming()

    const rendered = await turnsRenderedBy(async () => {
      write(' word')
      await expect.element(canvas().getByText('Streamed word')).toBeVisible()
    })

    expect(rendered).toEqual({
      canvas: false,
      boxes: [],
      content: [uuid(15)],
      inputs: [],
    })
  })

  it('renders no other Reply when a streaming one grows', async () => {
    const write = await renderStreaming()
    const before = nodeOf('Streamed').element().getBoundingClientRect().height

    const rendered = await turnsRenderedBy(async () => {
      write('\n\nTwo\n\nThree')
      await expect
        .poll(() => nodeOf('Streamed').element().getBoundingClientRect().height)
        .toBeGreaterThan(before)
      await settledViewport()
    })

    expect(rendered).toEqual({
      canvas: false,
      boxes: [uuid(15)],
      content: [uuid(15)],
      inputs: [],
    })
  })

  it('renders only the boxes whose Thread highlight changed when one is hovered, and no Reply’s content', async () => {
    await renderCanvas(forkedTree())
    await expect.element(page.getByText('Reply five')).toBeVisible()
    await hoverAway()
    await settledViewport()

    const rendered = await turnsRenderedBy(async () => {
      await page.getByText('Prompt three').hover()
      await expect.poll(highlightedEdges).toContain(edge(11, 3))
    })

    expect(rendered).toMatchObject({
      boxes: [uuid(12)],
      content: [],
      inputs: [uuid(12)],
    })
  })

  it('renders no Input when the sidebar, a Provider nobody picked or a program’s download changes', async () => {
    const {main} = await renderCanvas(forkedTree())
    await expect.element(page.getByText('Reply five')).toBeVisible()
    await hoverAway()
    await settledViewport()

    const rendered = await turnsRenderedBy(async () => {
      main.publish({
        type: 'LAYOUT_CHANGED',
        layout: {...DEFAULT_LAYOUT, sidebarOpen: false},
      })
      main.publish({
        type: 'USAGE_UPDATED',
        provider: 'chatgpt',
        usage: {
          readable: true,
          windows: [],
          onCredits: false,
          updatedAt: createdAt,
        },
      })

      for (const status of PROVIDERS) {
        main.publish({
          type: 'PROVIDER_STATUS',
          ...status,
          program: {
            state: 'downloading',
            progress: {receivedBytes: 512, totalBytes: 1024},
          },
        })
      }

      await reactCaughtUp()
    })

    expect(rendered).toEqual({
      canvas: false,
      boxes: [],
      content: [],
      inputs: [],
    })
  })

  it('renders no box’s content when a box beside it grows and moves it', async () => {
    const write = await renderStreaming({canvasOrientation: 'horizontal'})

    const rendered = await turnsRenderedBy(async () => {
      write('\n\nTwo\n\nThree')
      await expect
        .element(canvas().getByText('Three', {exact: true}))
        .toBeVisible()
      await settledViewport()
    })

    expect(rendered.boxes).toContain(uuid(3))
    expect(rendered.content).toEqual([uuid(15)])
    expect(rendered.inputs).toEqual([])
  })
})
