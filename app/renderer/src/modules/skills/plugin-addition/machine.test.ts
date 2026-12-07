import type {PluginAdditionEvent, PluginAdditionState} from './machine'
import type {PluginFound} from '@uz/contract/skills'

import {describe, expect, it} from 'vitest'

import {initialPluginAddition, pluginAdditionTransition} from './machine'

const local: PluginFound = {
  folder: '/plugins/writer',
  name: 'Writer',
  namespaced: false,
  skills: [],
  mcpServers: [
    {
      name: 'Files',
      transport: {type: 'stdio', command: 'npx', args: [], env: {}},
    },
  ],
  unsupported: [],
  dropped: [],
}

const web: PluginFound = {
  ...local,
  mcpServers: [
    {
      name: 'Calendar',
      transport: {type: 'http', url: 'https://example.com/mcp', headers: {}},
    },
  ],
}

const ALL: PluginAdditionEvent[] = [
  {type: 'addClicked'},
  {type: 'read', found: local},
  {type: 'readRefused', error: 'Unreadable'},
  {type: 'confirmed'},
  {type: 'canceled'},
  {type: 'added'},
  {type: 'refused', error: 'Full'},
]

/** The events, other than `types`, that change `state`. */
function takenBesides(
  state: PluginAdditionState,
  ...types: PluginAdditionEvent['type'][]
) {
  return ALL.flatMap(event =>
    !types.includes(event.type) &&
    pluginAdditionTransition(state, event) !== state
      ? [event.type]
      : []
  )
}

const failed: PluginAdditionState = {status: 'failed', error: 'Unreadable'}
const reading: PluginAdditionState = {status: 'reading'}
const reviewing: PluginAdditionState = {status: 'reviewing', found: local}

function adding(reviewed: boolean): PluginAdditionState {
  return {status: 'adding', found: local, reviewed}
}

const refused: PluginAdditionState = {
  status: 'refused',
  found: local,
  error: 'Full',
}

describe('the Plugin addition machine', () => {
  describe.each([
    ['idle', initialPluginAddition],
    ['failed', failed],
  ] as const)('%s', (_, state) => {
    it('reads a Plugin on addClicked, and ignores every other event', () => {
      expect(pluginAdditionTransition(state, {type: 'addClicked'})).toEqual(
        reading
      )
      expect(takenBesides(state, 'addClicked')).toEqual([])
    })
  })

  describe('reading', () => {
    it('reviews a Plugin with a local server first, and adds one without at once', () => {
      expect(
        pluginAdditionTransition(reading, {type: 'read', found: local})
      ).toEqual(reviewing)
      expect(
        pluginAdditionTransition(reading, {type: 'read', found: web})
      ).toEqual({status: 'adding', found: web, reviewed: false})
    })

    it('does nothing more when the user closed the picker, and holds main’s refusal', () => {
      expect(
        pluginAdditionTransition(reading, {type: 'read', found: null})
      ).toEqual(initialPluginAddition)
      expect(
        pluginAdditionTransition(reading, {
          type: 'readRefused',
          error: 'Unreadable',
        })
      ).toEqual(failed)
    })

    it('ignores every other event', () => {
      expect(takenBesides(reading, 'read', 'readRefused')).toEqual([])
    })
  })

  describe('reviewing', () => {
    it('adds on confirmed, adds nothing on canceled, and ignores every other event', () => {
      expect(pluginAdditionTransition(reviewing, {type: 'confirmed'})).toEqual(
        adding(true)
      )
      expect(pluginAdditionTransition(reviewing, {type: 'canceled'})).toEqual(
        initialPluginAddition
      )
      expect(takenBesides(reviewing, 'confirmed', 'canceled')).toEqual([])
    })
  })

  describe('adding', () => {
    it('closes once added', () => {
      expect(pluginAdditionTransition(adding(true), {type: 'added'})).toEqual(
        initialPluginAddition
      )
      expect(pluginAdditionTransition(adding(false), {type: 'added'})).toEqual(
        initialPluginAddition
      )
    })

    it('keeps a refusal on the review screen, or under the buttons when there was none', () => {
      const error = {type: 'refused', error: 'Full'} as const

      expect(pluginAdditionTransition(adding(true), error)).toEqual(refused)
      expect(pluginAdditionTransition(adding(false), error)).toEqual({
        status: 'failed',
        error: 'Full',
      })
    })

    it('ignores every other event', () => {
      expect(takenBesides(adding(true), 'added', 'refused')).toEqual([])
    })
  })

  describe('refused', () => {
    it('adds again on confirmed, closes on canceled, and ignores every other event', () => {
      expect(pluginAdditionTransition(refused, {type: 'confirmed'})).toEqual(
        adding(true)
      )
      expect(pluginAdditionTransition(refused, {type: 'canceled'})).toEqual(
        initialPluginAddition
      )
      expect(takenBesides(refused, 'confirmed', 'canceled')).toEqual([])
    })
  })
})
