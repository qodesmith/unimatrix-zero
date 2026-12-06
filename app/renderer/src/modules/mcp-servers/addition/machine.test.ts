import type {AdditionEvent, AdditionState} from './machine'
import type {McpServerDraft} from '@uz/contract/mcp-servers'

import {describe, expect, it} from 'vitest'

import {additionTransition, initialAddition} from './machine'

const local: McpServerDraft = {
  name: 'Files',
  transport: {type: 'stdio', command: 'npx', args: ['files'], env: {}},
}

const web: McpServerDraft = {
  name: 'Calendar',
  transport: {type: 'http', url: 'https://example.com/mcp', headers: {}},
}

const dropped = [{server: 'Calendar', what: 'its OAuth client id'}]

const ALL: AdditionEvent[] = [
  {type: 'addClicked'},
  {type: 'importClicked', from: 'codex'},
  {type: 'drafted', draft: web},
  {type: 'imported', servers: [web], dropped: [], file: '/x'},
  {type: 'importRefused', error: 'Unreadable'},
  {type: 'confirmed'},
  {type: 'canceled'},
  {type: 'added'},
  {type: 'refused', error: 'The disk is full.'},
]

function except(...types: AdditionEvent['type'][]) {
  return ALL.filter(event => !types.includes(event.type))
}

/** The events, other than `types`, that change `state`. */
function takenBesides(state: AdditionState, ...types: AdditionEvent['type'][]) {
  return except(...types)
    .filter(event => additionTransition(state, event) !== state)
    .map(event => event.type)
}

const failed: AdditionState = {status: 'failed', error: 'Unreadable'}

const foundNothing: AdditionState = {
  status: 'foundNothing',
  from: 'claude-code',
  file: null,
  dropped: [],
}

const drafting: AdditionState = {status: 'drafting', draft: null}

const importing: AdditionState = {status: 'importing', from: 'claude-code'}

const reviewing: AdditionState = {
  status: 'reviewing',
  servers: [local, web],
  dropped,
  back: null,
}

const reviewingTyped: AdditionState = {
  status: 'reviewing',
  servers: [local],
  dropped: [],
  back: local,
}

function adding(step: 'form' | 'review' | 'none'): AdditionState {
  return {status: 'adding', servers: [local], dropped, step}
}

function refused(step: 'form' | 'review'): AdditionState {
  return {status: 'refused', servers: [local], dropped, step, error: 'Full'}
}

// @ts-expect-error a refusal shown under the buttons has no dialog to go back to
void ({...refused('form'), step: 'none'} satisfies AdditionState)

describe('the addition machine', () => {
  describe.each([
    ['idle', initialAddition],
    ['failed', failed],
    ['foundNothing', foundNothing],
  ] as const)('%s', (_, state) => {
    it('opens the form on addClicked, and imports on importClicked', () => {
      expect(additionTransition(state, {type: 'addClicked'})).toEqual(drafting)
      expect(
        additionTransition(state, {type: 'importClicked', from: 'codex'})
      ).toEqual({status: 'importing', from: 'codex'})
    })

    it('ignores every other event', () => {
      expect(takenBesides(state, 'addClicked', 'importClicked')).toEqual([])
    })
  })

  describe('drafting', () => {
    it('reviews a local server first, adds a web one at once, and closes on canceled', () => {
      expect(
        additionTransition(drafting, {type: 'drafted', draft: local})
      ).toEqual(reviewingTyped)
      expect(
        additionTransition(drafting, {type: 'drafted', draft: web})
      ).toEqual({status: 'adding', servers: [web], dropped: [], step: 'form'})
      expect(additionTransition(drafting, {type: 'canceled'})).toEqual(
        initialAddition
      )
    })

    it('ignores every other event', () => {
      expect(takenBesides(drafting, 'drafted', 'canceled')).toEqual([])
    })
  })

  describe('importing', () => {
    it('reviews the whole import when one server is local, with what was dropped', () => {
      expect(
        additionTransition(importing, {
          type: 'imported',
          servers: [web, local],
          dropped,
          file: '/x',
        })
      ).toEqual({
        status: 'reviewing',
        servers: [web, local],
        dropped,
        back: null,
      })
    })

    it('adds an import with no local server at once', () => {
      expect(
        additionTransition(importing, {
          type: 'imported',
          servers: [web],
          dropped,
          file: '/x',
        })
      ).toEqual({status: 'adding', servers: [web], dropped, step: 'none'})
    })

    it('says it found nothing, naming the file read and what was dropped', () => {
      expect(
        additionTransition(importing, {
          type: 'imported',
          servers: [],
          dropped,
          file: '/x',
        })
      ).toEqual({
        status: 'foundNothing',
        from: 'claude-code',
        file: '/x',
        dropped,
      })
    })

    it('holds main’s refusal', () => {
      expect(
        additionTransition(importing, {
          type: 'importRefused',
          error: 'Unreadable',
        })
      ).toEqual(failed)
    })

    it('ignores every other event', () => {
      expect(takenBesides(importing, 'imported', 'importRefused')).toEqual([])
    })
  })

  describe('reviewing', () => {
    it('goes back to the form, as typed, on canceled for a server typed by hand', () => {
      expect(additionTransition(reviewingTyped, {type: 'canceled'})).toEqual({
        status: 'drafting',
        draft: local,
      })
    })

    it('adds on confirmed, and adds nothing on canceled for an import', () => {
      expect(additionTransition(reviewing, {type: 'confirmed'})).toEqual({
        status: 'adding',
        servers: [local, web],
        dropped,
        step: 'review',
      })
      expect(additionTransition(reviewing, {type: 'canceled'})).toEqual(
        initialAddition
      )
    })

    it('ignores every other event', () => {
      expect(takenBesides(reviewing, 'confirmed', 'canceled')).toEqual([])
    })
  })

  describe('adding', () => {
    it('closes once added', () => {
      for (const step of ['form', 'review', 'none'] as const) {
        expect(additionTransition(adding(step), {type: 'added'})).toEqual(
          initialAddition
        )
      }
    })

    it('keeps a refusal in the dialog it came from, or under the buttons when there was none', () => {
      const error = {type: 'refused', error: 'Full'} as const

      expect(additionTransition(adding('form'), error)).toEqual(refused('form'))
      expect(additionTransition(adding('review'), error)).toEqual(
        refused('review')
      )
      expect(additionTransition(adding('none'), error)).toEqual({
        status: 'failed',
        error: 'Full',
      })
    })

    it('ignores every other event', () => {
      expect(takenBesides(adding('form'), 'added', 'refused')).toEqual([])
    })
  })

  describe('refused', () => {
    it('takes the form again, and closes on canceled', () => {
      expect(
        additionTransition(refused('form'), {type: 'drafted', draft: web})
      ).toEqual({status: 'adding', servers: [web], dropped: [], step: 'form'})
      expect(additionTransition(refused('form'), {type: 'canceled'})).toEqual(
        initialAddition
      )
      expect(takenBesides(refused('form'), 'drafted', 'canceled')).toEqual([])
    })

    it('adds the reviewed servers again on confirmed, and closes on canceled', () => {
      expect(
        additionTransition(refused('review'), {type: 'confirmed'})
      ).toEqual(adding('review'))
      expect(additionTransition(refused('review'), {type: 'canceled'})).toEqual(
        initialAddition
      )
      expect(takenBesides(refused('review'), 'confirmed', 'canceled')).toEqual(
        []
      )
    })
  })
})
