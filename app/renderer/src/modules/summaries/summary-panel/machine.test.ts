import type {SummaryPanelEvent, SummaryPanelState, SummaryRun} from './machine'

import {describe, expect, it} from 'vitest'

import {
  asksToDiscard,
  initialSummaryPanel,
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
  kept: false,
} satisfies SummaryPanelState

const stopped = {
  status: 'stopped',
  run,
  text: 'Half',
  kept: false,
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

// @ts-expect-error a running Summary can’t be kept yet: Copy and Save come after
void ({...running, kept: true} satisfies SummaryPanelState)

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
  kept: {type: 'kept'},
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
        kept: false,
      })
    })

    it('keeps the text that streamed once stopped, not yet copied or saved', () => {
      expect(
        summaryPanelTransition(running, {
          type: 'finished',
          summaryId: run.summaryId,
          status: 'stopped',
        })
      ).toEqual({status: 'stopped', run, text: 'So far', kept: false})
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

    it('ignores kept, since Copy and Save come after', () => {
      expect(summaryPanelTransition(running, EVENTS.kept)).toBe(running)
    })
  })

  describe.each([
    ['complete', complete],
    ['stopped', stopped],
  ] as const)('%s', (_, done) => {
    it('marks the text kept once copied or saved, and stays put on a second', () => {
      const kept = summaryPanelTransition(done, EVENTS.kept)

      expect(kept).toEqual({...done, kept: true})
      expect(summaryPanelTransition(kept, EVENTS.kept)).toBe(kept)
    })

    it('is replaced by a new Summary, and closes', () => {
      expect(summaryPanelTransition(done, EVENTS.started)).toEqual(startedNext)
      expect(summaryPanelTransition(done, EVENTS.closed)).toEqual(
        initialSummaryPanel
      )
    })

    it('ignores main’s events that come after it ended', () => {
      expect(movedBy(done, ['kept', 'started', 'closed'])).toEqual([])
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
  it('asks for text neither copied nor saved, while running too', () => {
    expect(asksToDiscard(running)).toBe(true)
    expect(asksToDiscard(complete)).toBe(true)
    expect(asksToDiscard(stopped)).toBe(true)
  })

  it('closes at once on text that was kept', () => {
    expect(asksToDiscard({...complete, kept: true})).toBe(false)
    expect(asksToDiscard({...stopped, kept: true})).toBe(false)
  })

  it('closes at once with no text to lose', () => {
    expect(asksToDiscard({...running, text: ''})).toBe(false)
    expect(asksToDiscard({...stopped, text: ''})).toBe(false)
    expect(asksToDiscard(failed)).toBe(false)
  })
})
