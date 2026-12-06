import type {Transitions} from '#modules/state-machine/main'
import type {
  McpDropped,
  McpImportSource,
  McpServerDraft,
} from '@uz/contract/mcp-servers'

import {machine} from '#modules/state-machine/main'

interface Addition {
  servers: McpServerDraft[]
  dropped: McpDropped[]
}

/** The dialog an add came from, which shows its refusal. */
type Step = 'form' | 'review'

export type AdditionState =
  | {status: 'idle'}
  | {status: 'failed'; error: string}
  | {
      status: 'foundNothing'
      from: McpImportSource
      file: string | null
      dropped: McpDropped[]
    }
  /** `draft`: what the form starts with, as the user last typed it. */
  | {status: 'drafting'; draft: McpServerDraft | null}
  | {status: 'importing'; from: McpImportSource}
  /** `back`: the server typed by hand that Cancel returns to the form with. */
  | ({status: 'reviewing'; back: McpServerDraft | null} & Addition)
  | ({status: 'adding'; step: Step | 'none'} & Addition)
  | ({status: 'refused'; step: Step; error: string} & Addition)

export type AdditionEvent =
  | {type: 'addClicked'}
  | {type: 'importClicked'; from: McpImportSource}
  | {type: 'drafted'; draft: McpServerDraft}
  | ({type: 'imported'; file: string | null} & Addition)
  | {type: 'importRefused'; error: string}
  | {type: 'confirmed'}
  | {type: 'canceled'}
  | {type: 'added'}
  | {type: 'refused'; error: string}

export const initialAddition: AdditionState = {status: 'idle'}

/** A review screen comes first when an addition runs a local command. */
function needsReview(servers: McpServerDraft[]) {
  return servers.some(server => server.transport.type === 'stdio')
}

function startOrReview(addition: Addition, step: Step | 'none'): AdditionState {
  const [typed] = addition.servers

  return needsReview(addition.servers)
    ? {
        status: 'reviewing',
        ...addition,
        back: step === 'form' && typed ? typed : null,
      }
    : {status: 'adding', ...addition, step}
}

const start = {
  addClicked: (): AdditionState => ({status: 'drafting', draft: null}),
  importClicked: (
    _: AdditionState,
    {from}: {from: McpImportSource}
  ): AdditionState => ({status: 'importing', from}),
}

const transitions = {
  idle: start,
  failed: start,
  foundNothing: start,
  drafting: {
    drafted: (_, {draft}) =>
      startOrReview({servers: [draft], dropped: []}, 'form'),
    canceled: () => initialAddition,
  },
  importing: {
    imported: ({from}, {servers, dropped, file}) =>
      servers.length === 0
        ? {status: 'foundNothing', from, file, dropped}
        : startOrReview({servers, dropped}, 'none'),
    importRefused: (_, {error}) => ({status: 'failed', error}),
  },
  reviewing: {
    confirmed: ({servers, dropped}) => ({
      status: 'adding',
      servers,
      dropped,
      step: 'review',
    }),
    canceled: ({back}) =>
      back === null ? initialAddition : {status: 'drafting', draft: back},
  },
  adding: {
    added: () => initialAddition,
    refused: ({servers, dropped, step}, {error}) =>
      step === 'none'
        ? {status: 'failed', error}
        : {status: 'refused', servers, dropped, step, error},
  },
  refused: {
    drafted: (state, {draft}) =>
      state.step === 'form'
        ? startOrReview({servers: [draft], dropped: []}, 'form')
        : state,
    confirmed: state =>
      state.step === 'review'
        ? {
            status: 'adding',
            servers: state.servers,
            dropped: state.dropped,
            step: 'review',
          }
        : state,
    canceled: () => initialAddition,
  },
} satisfies Transitions<AdditionState, AdditionEvent>

export const additionTransition = machine<AdditionState, AdditionEvent>(
  transitions
)
