import type {Transitions} from '#modules/state-machine/main'
import type {RestorePreview, RestoreRequest} from '@uz/contract/archives'

import {machine} from '#modules/state-machine/main'
import {archiveFits} from '@uz/contract/archives'

export type RestoreChoices = Pick<
  RestoreRequest,
  'useArchived' | 'useSettings' | 'keepOwnModes' | 'keepGrants'
> & {
  /** Trees here unticked in the narrowing list: they keep their own mode. */
  keepHere: string[]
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
  | {type: 'chose'; treeId: string; useArchived: boolean}
  | {type: 'settingsChosen'; useSettings: boolean}
  | {
      type: 'keepChosen'
      what: 'ownMode' | 'grants'
      treeId: string
      keep: boolean
    }
  | {type: 'switchChosen'; treeId: string; switched: boolean}
  | {type: 'restorePressed'}
  | {type: 'deleteConfirmed'}
  | {type: 'deleteCanceled'}
  | {type: 'restored'}
  | {type: 'restoreFailed'; error: string}
  | {type: 'dismissed'}

/** Every state that shows the preview. */
export type PreviewState = Extract<
  RestoreState,
  {status: 'choosing' | 'confirming' | 'restoring'}
>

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
  {
    useArchived,
    useSettings,
  }: Pick<RestoreChoices, 'useArchived' | 'useSettings'>
) {
  return preview.added.length > 0 || useArchived.length > 0 || useSettings
}

function choosing(preview: RestorePreview): RestoreState {
  return {
    status: 'choosing',
    preview,
    useArchived: [],
    useSettings: false,
    keepOwnModes: [],
    keepGrants: [],
    keepHere: [],
    error: null,
  }
}

function chosen({
  preview,
  useArchived,
  useSettings,
  keepOwnModes,
  keepGrants,
  keepHere,
}: Chosen): Chosen {
  return {
    preview,
    useArchived,
    useSettings,
    keepOwnModes,
    keepGrants,
    keepHere,
  }
}

function toggled(ids: string[], id: string, on: boolean) {
  if (ids.includes(id) === on) return ids

  return on ? [...ids, id] : ids.filter(other => other !== id)
}

function openAsked(
  _: RestoreState,
  {request}: {request: string}
): RestoreState {
  return {status: 'opening', request}
}

const transitions = {
  closed: {openAsked},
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
    settingsChosen: (state, {useSettings}) => {
      const next = state.preview.hasSettings && useSettings

      if (next === state.useSettings) return state

      // Like the narrowing prompt, the list starts with every box ticked.
      return {...state, useSettings: next, keepHere: [], error: null}
    },
    keepChosen: (state, {what, treeId, keep}) => {
      const listed = state.preview.archivedPermissions.some(
        tree => tree.treeId === treeId
      )

      if (!listed) return state

      const keeping = what === 'ownMode' ? 'keepOwnModes' : 'keepGrants'
      const ids = toggled(state[keeping], treeId, keep)

      return ids === state[keeping]
        ? state
        : {...state, [keeping]: ids, error: null}
    },
    switchChosen: (state, {treeId, switched}) => {
      const listed = state.preview.ownModesHere.some(
        tree => tree.treeId === treeId
      )

      if (!listed) return state

      const keepHere = toggled(state.keepHere, treeId, !switched)

      return keepHere === state.keepHere
        ? state
        : {...state, keepHere, error: null}
    },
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
