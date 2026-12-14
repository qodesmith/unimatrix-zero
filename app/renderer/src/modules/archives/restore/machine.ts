import type {Transitions} from '#modules/state-machine/main'
import type {RestorePreview} from '@uz/contract/archives'

import {machine} from '#modules/state-machine/main'
import {archiveFits} from '@uz/contract/archives'

export interface RestoreChoices {
  /** The differing Trees to replace; every other one keeps yours. */
  useArchived: readonly string[]
  useSettings: boolean
}

type Chosen = RestoreChoices & {preview: RestorePreview}

export type RestoreState =
  | {status: 'closed'}
  | {status: 'opening'; request: string}
  | {status: 'refused'; error: string}
  | ({status: 'choosing'; error: string | null} & Chosen)
  | ({status: 'confirming'} & Chosen)
  | ({status: 'restoring'} & Chosen)

export type RestoreEvent =
  | {type: 'openAsked'; request: string}
  | {type: 'opened'; request: string; preview: RestorePreview}
  | {type: 'openFailed'; request: string; error: string}
  | {type: 'picked'; preview: RestorePreview}
  | {type: 'pickFailed'; error: string}
  | {type: 'chose'; treeId: string; useArchived: boolean}
  | {type: 'settingsChosen'; useSettings: boolean}
  | {type: 'restorePressed'}
  | {type: 'deleteConfirmed'}
  | {type: 'deleteCanceled'}
  | {type: 'restored'}
  | {type: 'restoreFailed'; error: string}
  | {type: 'dismissed'}

export const initialRestore: RestoreState = {status: 'closed'}

export function turnsDeleted(
  preview: RestorePreview,
  useArchived: readonly string[]
) {
  return preview.different
    .filter(({treeId}) => useArchived.includes(treeId))
    .reduce((sum, tree) => sum + tree.localOnly, 0)
}

export function changesAnything(
  preview: RestorePreview,
  {useArchived, useSettings}: RestoreChoices
) {
  return preview.added.length > 0 || useArchived.length > 0 || useSettings
}

function choosing(preview: RestorePreview): RestoreState {
  return {
    status: 'choosing',
    preview,
    useArchived: [],
    useSettings: false,
    error: null,
  }
}

function chosen({preview, useArchived, useSettings}: Chosen): Chosen {
  return {preview, useArchived, useSettings}
}

function openAsked(
  _: RestoreState,
  {request}: {request: string}
): RestoreState {
  return {status: 'opening', request}
}

const transitions = {
  closed: {
    openAsked,
    picked: (_, {preview}) => choosing(preview),
    pickFailed: (_, {error}) => ({status: 'refused', error}),
  },
  opening: {
    opened: (state, {request, preview}) =>
      request === state.request ? choosing(preview) : state,
    openFailed: (state, {request, error}) =>
      request === state.request ? {status: 'refused', error} : state,
    dismissed: () => initialRestore,
  },
  refused: {
    openAsked,
    dismissed: () => initialRestore,
  },
  choosing: {
    openAsked,
    chose: (state, {treeId, useArchived}) => {
      const differs = state.preview.different.some(
        tree => tree.treeId === treeId
      )

      if (!differs || state.useArchived.includes(treeId) === useArchived) {
        return state
      }

      const others = state.useArchived.filter(id => id !== treeId)

      return {
        ...state,
        useArchived: useArchived ? [...others, treeId] : others,
        error: null,
      }
    },
    settingsChosen: (state, {useSettings}) => ({
      ...state,
      useSettings: state.preview.hasSettings && useSettings,
      error: null,
    }),
    restorePressed: state => {
      const {preview} = state

      if (!changesAnything(preview, state)) return state

      if (!archiveFits(preview.needed, preview.free)) return state

      return turnsDeleted(preview, state.useArchived) > 0
        ? {status: 'confirming', ...chosen(state)}
        : {status: 'restoring', ...chosen(state)}
    },
    dismissed: () => initialRestore,
  },
  confirming: {
    deleteConfirmed: state => ({status: 'restoring', ...chosen(state)}),
    deleteCanceled: state => ({
      status: 'choosing',
      ...chosen(state),
      error: null,
    }),
  },
  restoring: {
    restored: () => initialRestore,
    restoreFailed: (state, {error}) => ({
      status: 'choosing',
      ...chosen(state),
      error,
    }),
  },
} satisfies Transitions<RestoreState, RestoreEvent>

export const restoreTransition = machine<RestoreState, RestoreEvent>(
  transitions
)
