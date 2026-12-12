import type {ExportSource, Exports} from '#modules/exports/main'
import type {ProviderHosts} from '#modules/provider-hosts/main'
import type {SettingsStore} from '#modules/settings/main'
import type {Desktop} from '#modules/tree-files/main'
import type {Turns} from '#modules/turns/main'
import type {ReadingPlan} from './plan'
import type {SummaryRunEvent, SummaryRunState} from './summary-run/machine'
import type {Command, SummaryPlan} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'
import type {OneShotFork, SignInRequest} from '@uz/contract/host'
import type {Model, ModelChoice, ProviderId} from '@uz/contract/providers'
import type {SummaryFinished, SummaryKind} from '@uz/contract/summaries'
import type {Reply} from '@uz/contract/turns'

import {
  longDate,
  outlineTree,
  safeName,
  saving,
  threadTurns,
} from '#modules/exports/main'
import {PROVIDER_NAMES, concreteId, modelName} from '@uz/contract/providers'
import {summaryPrompt} from '@uz/contract/summaries'
import fs from 'node:fs/promises'

import {FALLBACK_CONTEXT_WINDOW, partBudget, planThread, planTree} from './plan'
import {combiningPrompt, partPrompt, wholePrompt} from './prompts'
import {readParts} from './read-parts'
import {initialSummaryRun, summaryRunTransition} from './summary-run/machine'

export interface SummariesDeps {
  exports: Pick<Exports, 'source'>
  turns: Pick<Turns, 'lastModel' | 'contextWindow' | 'summaryFork'>
  listedModels: (provider: ProviderId) => Model[]
  settings: Pick<SettingsStore, 'read'>
  hosts: Pick<ProviderHosts, 'ready' | 'runOneShot'>
  vendorProgramFor: (provider: ProviderId) => SignInRequest
  publish: (event: AppEvent) => void
  desktop: Pick<Desktop, 'pickSaveFile'>
  now: () => Date
}

export type Summaries = ReturnType<typeof createSummaries>

type SummaryCommand<T extends Command['type']> = Omit<
  Extract<Command, {type: T}>,
  'type'
>

type SummaryOf = Omit<SummaryCommand<'summary.plan'>, 'model'>

interface Header {
  title: string
  model: string
  date: string
  covers: string
}

interface Summary {
  state: SummaryRunState
  text: string
  aborter: AbortController
  header: Header
}

interface PlannedSummary {
  kind: SummaryKind
  model: ModelChoice
  plan: ReadingPlan
  covers: string
  title: string
}

const NOTHING_YET =
  'This Tree has nothing to summarize yet. Send a Prompt first.'

const REPLY_GONE = 'That Reply no longer exists.'

const EMPTY_ANSWER = 'The AI answered with no text.'

function written(answer: string) {
  const whole = answer.trim()

  if (whole === '') throw new Error(EMPTY_ANSWER)

  return whole
}

const COVERED_WORDS = 8

function opening(text: string) {
  const words = text.trim().split(/\s+/).filter(Boolean)
  const shown = words.slice(0, COVERED_WORDS).join(' ')

  return words.length > COVERED_WORDS ? `${shown}…` : shown
}

function threadCovered(source: ExportSource, reply: Reply) {
  const prompt = source.prompts.find(({id}) => id === reply.promptId)
  const words = opening(prompt?.text ?? '') || prompt?.attachments[0]?.name

  return words
    ? `the Thread up to the Reply to “${words}”`
    : 'the Thread up to the chosen Reply'
}

function failure(message: string) {
  const said = message.trim()
  const ended = said === '' || /[.!?…]$/.test(said) ? said : `${said}.`

  return said === ''
    ? 'The Summary couldn’t be written. Try again, or pick another Model.'
    : `The Summary couldn’t be written: ${ended} Try again, or pick another Model.`
}

function markdownOf({header, text}: Summary) {
  return [
    `# Summary of ${header.title}`,
    '',
    `- **Covers:** ${header.covers}`,
    `- **Model:** ${header.model}`,
    `- **Date:** ${header.date}`,
    '',
    '---',
    '',
    text.endsWith('\n') ? text : `${text}\n`,
  ].join('\n')
}

/**
 * Writes Summaries outside the Tree. Each one's text lives here only, until
 * the window closes it.
 */
export function createSummaries({
  exports,
  turns,
  listedModels,
  settings,
  hosts,
  vendorProgramFor,
  publish,
  desktop,
  now,
}: SummariesDeps) {
  const summaries = new Map<string, Summary>()

  function budgetFor(model: ModelChoice) {
    return partBudget(turns.contextWindow(model) ?? FALLBACK_CONTEXT_WINDOW)
  }

  function onRepliesModel(reply: Reply, {provider, model}: ModelChoice) {
    const listed = listedModels(provider)

    return (
      provider === reply.provider &&
      concreteId(listed, model) === concreteId(listed, reply.model)
    )
  }

  function threadPlan(
    treeId: string,
    source: ExportSource,
    replyId: string,
    picked: ModelChoice | null
  ): PlannedSummary {
    const reply = source.replies.find(({id}) => id === replyId)

    if (!reply) throw new Error(REPLY_GONE)

    const model = picked ?? {provider: reply.provider, model: reply.model}

    const fork = onRepliesModel(reply, model)
      ? turns.summaryFork(treeId, replyId, model)
      : null

    return {
      kind: 'thread',
      model,
      plan: planThread({
        units: threadTurns(source, replyId),
        budget: budgetFor(model),
        fork,
        contextSize: reply.contextSize,
      }),
      covers: threadCovered(source, reply),
      title: source.title,
    }
  }

  /** Null when the Tree is gone. */
  async function resolve(
    {treeId, target}: SummaryOf,
    picked: ModelChoice | null
  ): Promise<PlannedSummary | null> {
    const source = await exports.source(treeId)

    if (!source) return null

    if (source.prompts.length === 0) throw new Error(NOTHING_YET)

    if (target.kind === 'thread') {
      return threadPlan(treeId, source, target.replyId, picked)
    }

    const model = picked ?? turns.lastModel()

    if (!model) throw new Error(NOTHING_YET)

    return {
      kind: 'tree',
      model,
      plan: planTree(outlineTree(source), budgetFor(model)),
      covers: 'the whole Tree',
      title: source.title,
    }
  }

  /** Whether the state took the event. */
  function send(summary: Summary, event: SummaryRunEvent) {
    const before = summary.state
    summary.state = summaryRunTransition(before, event)

    return summary.state !== before
  }

  function finished(summary: Summary, event: SummaryFinished) {
    if (summaries.get(event.summaryId) === summary) publish(event)
  }

  async function run(
    summaryId: string,
    summary: Summary,
    {kind, model, plan}: PlannedSummary
  ) {
    const {signal} = summary.aborter
    const prompt = summaryPrompt(settings.read(), kind)

    async function ask(
      text: string,
      fork: OneShotFork | undefined,
      onText?: (delta: string) => void
    ) {
      return hosts.runOneShot(
        model.provider,
        {
          prompt: text,
          model: model.model,
          vendorProgram: vendorProgramFor(model.provider),
          ...(fork ? {fork} : {}),
        },
        {signal, ...(onText ? {onText} : {})}
      )
    }

    function show(delta: string) {
      summary.text += delta
      publish({type: 'SUMMARY_TEXT', summaryId, delta})
    }

    async function answer(text: string, fork?: OneShotFork) {
      return written(await ask(text, fork, show))
    }

    let shown = ''

    function progress(read: number, atOnce: number, combining: boolean) {
      const key = `${read} ${atOnce} ${combining}`

      if (key === shown) return

      shown = key
      publish({
        type: 'SUMMARY_PROGRESS',
        summaryId,
        read,
        parts: plan.parts.length,
        atOnce,
        combining,
      })
    }

    function ended(message: string) {
      switch (summary.state.status) {
        case 'stopped':
          finished(summary, {
            type: 'SUMMARY_FINISHED',
            summaryId,
            status: 'stopped',
          })
          break
        case 'failed': {
          // A host that went down says so in words meant for developers.
          const said = hosts.ready(model.provider)
            ? message
            : `${PROVIDER_NAMES[model.provider]} stopped while writing it.`

          summary.aborter.abort()
          finished(summary, {
            type: 'SUMMARY_FINISHED',
            summaryId,
            status: 'failed',
            message: failure(said),
          })

          break
        }

        case 'running':
        case 'stopping':
        case 'complete':
          break
        default:
          throw new Error('Unknown Summary run state.')
      }
    }

    try {
      const [only, ...more] = plan.parts
      let text: string

      if (only && more.length === 0) {
        text = await answer(wholePrompt(only, prompt), only.fork)
      } else {
        const read = await readParts(
          plan.parts,
          async (part, parentSummary) =>
            written(
              await ask(partPrompt(kind, part, parentSummary), part.fork)
            ),
          reading => progress(reading.read, reading.atOnce, false)
        )

        progress(plan.parts.length, 0, true)
        text = await answer(combiningPrompt(kind, plan.parts, read, prompt))
      }

      summary.text = text

      if (send(summary, {type: 'answered'})) {
        finished(summary, {
          type: 'SUMMARY_FINISHED',
          summaryId,
          status: 'complete',
          text,
        })
      }
    } catch (error) {
      if (send(summary, {type: 'failed'})) {
        ended(error instanceof Error ? error.message : String(error))
      }
    }
  }

  function stop(summaryId: string) {
    const summary = summaries.get(summaryId)

    if (summary && send(summary, {type: 'stopAsked'})) summary.aborter.abort()
  }

  return {
    /** Null when the Tree is gone. */
    async plan(
      of: SummaryCommand<'summary.plan'>
    ): Promise<SummaryPlan | null> {
      const resolved = await resolve(of, of.model)

      return (
        resolved && {
          model: resolved.model,
          tokens: resolved.plan.tokens,
          parts: resolved.plan.parts.length,
          forksSession: resolved.plan.forksSession,
        }
      )
    },

    /** Null when the Tree is gone; the Summary itself arrives in events. */
    async start({summaryId, model, ...of}: SummaryCommand<'summary.start'>) {
      const resolved = await resolve(of, model)

      if (!resolved) return null

      if (!hosts.ready(model.provider)) {
        throw new Error(
          `Connect ${PROVIDER_NAMES[model.provider]} to write this Summary.`
        )
      }

      const summary: Summary = {
        state: initialSummaryRun,
        text: '',
        aborter: new AbortController(),
        header: {
          title: resolved.title,
          model: modelName(listedModels(model.provider), model.model),
          date: longDate(now()),
          covers: resolved.covers,
        },
      }

      summaries.set(summaryId, summary)
      void run(summaryId, summary, resolved)

      return {}
    },

    stop,

    close(summaryId: string) {
      stop(summaryId)
      summaries.delete(summaryId)
    },

    /** Null when the Summary was closed. */
    async save(summaryId: string) {
      const summary = summaries.get(summaryId)

      if (!summary) return null

      switch (summary.state.status) {
        case 'complete':
        case 'stopped':
          break
        case 'running':
        case 'stopping':
        case 'failed':
          throw new Error('Only a finished Summary can be saved.')
        default:
          throw new Error('Unknown Summary run state.')
      }

      const target = await desktop.pickSaveFile(
        `${safeName(summary.header.title, 'Untitled Tree')} - Summary.md`
      )

      if (target === null) return {saved: false}

      const markdown = markdownOf(summary)

      await saving('Summary', async () => fs.writeFile(target, markdown))

      return {saved: true}
    },
  }
}
