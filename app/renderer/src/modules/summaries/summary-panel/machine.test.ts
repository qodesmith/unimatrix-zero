import type {SummaryPanelEvent, SummaryPanelState, SummaryRun} from './machine'

import {describe, expect, it} from 'vitest'

import {
  asksToDiscard,
  initialSummaryPanel,
  offersCopyAndSave,
  summaryPanelTransition,
} from './machine'

const run: SummaryRun = {
  summaryId: '019b0000-0000-7000-8000-000000000001',
  treeId: '019b0000-0000-7000-8000-0000000000aa',
  target: {kind: 'tree'},
  model: {provider: 'claude', model: 'fake'},
  modelName: 'Fake',
  title: 'Summary of “Lisbon trip”',
}

const next: SummaryRun = {
  ...run,
  summaryId: '019b0000-0000-7000-8000-000000000002',
}

const other = '019b0000-0000-7000-8000-0000000000ff'

const partsRead = {read: 3, parts: 7, atOnce: 3, combining: false}

const running = {
  status: 'running',
  run,
  progress: null,
  text: 'So far',
} satisfies SummaryPanelState

const complete = {
  status: 'complete',
  run,
  text: 'All of it',
  copiedOrSaved: false,
} satisfies SummaryPanelState

const stopped = {
  status: 'stopped',
  run,
  text: 'Half',
  copiedOrSaved: false,
} satisfies SummaryPanelState

const failed = {
  status: 'failed',
  run,
  message: 'Claude stopped answering.',
} satisfies SummaryPanelState

const startedNext = {
  status: 'running',
  run: next,
  progress: null,
  text: '',
} satisfies SummaryPanelState

// @ts-expect-error a failed Summary keeps no text
void ({...failed, text: 'Half'} satisfies SummaryPanelState)

// @ts-expect-error a running Summary can’t be copied or saved yet: Copy and Save come after
void ({...running, copiedOrSaved: true} satisfies SummaryPanelState)

const EVENTS = {
  started: {type: 'started', run: next},
  progressed: {
    type: 'progressed',
    summaryId: run.summaryId,
    progress: partsRead,
  },
  streamed: {type: 'streamed', summaryId: run.summaryId, delta: ' more'},
  finished: {
    type: 'finished',
    summaryId: run.summaryId,
    status: 'complete',
    text: 'So far, all of it',
  },
  copied: {type: 'copied'},
  saved: {type: 'saved'},
  closed: {type: 'closed'},
} satisfies Record<SummaryPanelEvent['type'], SummaryPanelEvent>

function movedBy(state: SummaryPanelState, taken: SummaryPanelEvent['type'][]) {
  return Object.entries(EVENTS).flatMap(([type, event]) =>
    taken.some(one => one === type) ||
    summaryPanelTransition(state, event) === state
      ? []
      : [type]
  )
}

describe('the Summary panel machine', () => {
  describe('closed', () => {
    it('opens running when a Summary starts', () => {
      expect(
        summaryPanelTransition(initialSummaryPanel, EVENTS.started)
      ).toEqual(startedNext)
    })

    it('ignores everything else', () => {
      expect(movedBy(initialSummaryPanel, ['started'])).toEqual([])
    })
  })

  describe('running', () => {
    it('shows how many parts are read', () => {
      expect(summaryPanelTransition(running, EVENTS.progressed)).toEqual({
        ...running,
        progress: partsRead,
      })
    })

    it('adds streamed text to what came before', () => {
      expect(summaryPanelTransition(running, EVENTS.streamed)).toEqual({
        ...running,
        text: 'So far more',
      })
    })

    it('shows main’s whole answer in place of what streamed once complete, not yet copied or saved', () => {
      expect(summaryPanelTransition(running, EVENTS.finished)).toEqual({
        status: 'complete',
        run,
        text: 'So far, all of it',
        copiedOrSaved: false,
      })
    })

    it('keeps the text that streamed once stopped, not yet copied or saved', () => {
      expect(
        summaryPanelTransition(running, {
          type: 'finished',
          summaryId: run.summaryId,
          status: 'stopped',
        })
      ).toEqual({status: 'stopped', run, text: 'So far', copiedOrSaved: false})
    })

    it('drops the text that streamed when it fails, holding main’s words', () => {
      expect(
        summaryPanelTransition(running, {
          type: 'finished',
          summaryId: run.summaryId,
          status: 'failed',
          message: 'Claude stopped answering.',
        })
      ).toEqual(failed)
    })

    it('ignores main’s events for a Summary it replaced', () => {
      const events: SummaryPanelEvent[] = [
        {...EVENTS.progressed, summaryId: other},
        {...EVENTS.streamed, summaryId: other},
        {...EVENTS.finished, summaryId: other},
      ]

      for (const event of events) {
        expect(summaryPanelTransition(running, event)).toBe(running)
      }
    })

    it('is replaced by a new Summary, and closes', () => {
      expect(summaryPanelTransition(running, EVENTS.started)).toEqual(
        startedNext
      )
      expect(summaryPanelTransition(running, EVENTS.closed)).toEqual(
        initialSummaryPanel
      )
    })

    it('ignores copied and saved, since Copy and Save come after', () => {
      expect(summaryPanelTransition(running, EVENTS.copied)).toBe(running)
      expect(summaryPanelTransition(running, EVENTS.saved)).toBe(running)
    })
  })

  describe.each([
    ['complete', complete],
    ['stopped', stopped],
  ] as const)('%s', (_, done) => {
    it.each(['copied', 'saved'] as const)(
      'marks the text copied or saved once %s, and stays put on either after',
      type => {
        const taken = summaryPanelTransition(done, EVENTS[type])

        expect(taken).toEqual({...done, copiedOrSaved: true})
        expect(summaryPanelTransition(taken, EVENTS.copied)).toBe(taken)
        expect(summaryPanelTransition(taken, EVENTS.saved)).toBe(taken)
      }
    )

    it('is replaced by a new Summary, and closes', () => {
      expect(summaryPanelTransition(done, EVENTS.started)).toEqual(startedNext)
      expect(summaryPanelTransition(done, EVENTS.closed)).toEqual(
        initialSummaryPanel
      )
    })

    it('ignores main’s events that come after it ended', () => {
      expect(movedBy(done, ['copied', 'saved', 'started', 'closed'])).toEqual(
        []
      )
    })
  })

  describe('failed', () => {
    it('is replaced by a Retry or a new Summary, and closes', () => {
      expect(summaryPanelTransition(failed, EVENTS.started)).toEqual(
        startedNext
      )
      expect(summaryPanelTransition(failed, EVENTS.closed)).toEqual(
        initialSummaryPanel
      )
    })

    it('ignores everything else, so there is nothing to keep', () => {
      expect(movedBy(failed, ['started', 'closed'])).toEqual([])
    })
  })
})

describe('asking to discard on Close', () => {
  it('asks while running, with or without text yet', () => {
    expect(asksToDiscard(running)).toBe(true)
    expect(asksToDiscard({...running, text: ''})).toBe(true)
  })

  it('asks for text neither copied nor saved', () => {
    expect(asksToDiscard(complete)).toBe(true)
    expect(asksToDiscard(stopped)).toBe(true)
  })

  it('closes at once on text that was copied or saved', () => {
    expect(asksToDiscard({...complete, copiedOrSaved: true})).toBe(false)
    expect(asksToDiscard({...stopped, copiedOrSaved: true})).toBe(false)
  })

  it('closes at once with no text to lose', () => {
    expect(asksToDiscard({...stopped, text: ''})).toBe(false)
    expect(asksToDiscard(failed)).toBe(false)
  })
})

describe('offering Copy and Save as Markdown…', () => {
  it('offers them on a complete Summary, and on a stopped one with text', () => {
    expect(offersCopyAndSave(complete)).toBe(true)
    expect(offersCopyAndSave(stopped)).toBe(true)
  })

  it('offers neither on a Summary stopped before any text', () => {
    expect(offersCopyAndSave({...stopped, text: ''})).toBe(false)
  })
})
