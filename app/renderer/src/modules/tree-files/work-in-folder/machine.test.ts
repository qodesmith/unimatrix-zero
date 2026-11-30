import type {WorkInFolderEvent, WorkInFolderState} from './machine'

import {describe, expect, it} from 'vitest'

import {initialWorkInFolder, workInFolderTransition} from './machine'

const linking = {status: 'linking'} satisfies WorkInFolderState
const notEmpty = {status: 'not-empty'} satisfies WorkInFolderState

const refused = {
  status: 'refused',
  error: 'That folder is gone.',
} satisfies WorkInFolderState

// @ts-expect-error only a refusal holds an error
void ({status: 'not-empty', error: 'Gone'} satisfies WorkInFolderState)

const ALL: WorkInFolderEvent[] = [
  {type: 'started'},
  {type: 'linked'},
  {type: 'canceled'},
  {type: 'found-not-empty'},
  {type: 'refused', error: 'Not now'},
  {type: 'dismissed'},
]

function except(...types: WorkInFolderEvent['type'][]) {
  return ALL.filter(event => !types.includes(event.type))
}

describe('the work in a folder machine', () => {
  describe('idle', () => {
    it('starts linking', () => {
      expect(
        workInFolderTransition(initialWorkInFolder, {type: 'started'})
      ).toEqual(linking)
    })

    it('ignores every event but started', () => {
      for (const event of except('started')) {
        expect(workInFolderTransition(initialWorkInFolder, event)).toBe(
          initialWorkInFolder
        )
      }
    })
  })

  describe('linking', () => {
    it('goes back to idle once linked or canceled', () => {
      expect(workInFolderTransition(linking, {type: 'linked'})).toBe(
        initialWorkInFolder
      )
      expect(workInFolderTransition(linking, {type: 'canceled'})).toBe(
        initialWorkInFolder
      )
    })

    it('holds a folder that isn’t empty, and a refusal with its reason', () => {
      expect(
        workInFolderTransition(linking, {type: 'found-not-empty'})
      ).toEqual(notEmpty)
      expect(
        workInFolderTransition(linking, {
          type: 'refused',
          error: 'That folder is gone.',
        })
      ).toEqual(refused)
    })

    it('ignores starting again and dismissing while it links', () => {
      for (const event of except(
        'linked',
        'canceled',
        'found-not-empty',
        'refused'
      )) {
        expect(workInFolderTransition(linking, event)).toBe(linking)
      }
    })
  })

  describe.each([
    ['not-empty', notEmpty],
    ['refused', refused],
  ] as const)('%s', (_name, state) => {
    it('starts again, to pick another folder, or is dismissed', () => {
      expect(workInFolderTransition(state, {type: 'started'})).toEqual(linking)
      expect(workInFolderTransition(state, {type: 'dismissed'})).toBe(
        initialWorkInFolder
      )
    })

    it('ignores every other event', () => {
      for (const event of except('started', 'dismissed')) {
        expect(workInFolderTransition(state, event)).toBe(state)
      }
    })
  })
})
