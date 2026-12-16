import type {Transitions} from '#modules/state-machine/main'
import type {NotSentReason} from '../problems'
import type {ReportRequest, ReportSendResult} from '@uz/contract/commands'

import {machine} from '#modules/state-machine/main'

import {sendBlocker} from '../problems'

export type ReportState =
  /** `refusal` is main's words when it couldn't build or send the Report. */
  | {status: 'editing'; refusal: string | null}
  | {status: 'sending'; request: ReportRequest}
  | {status: 'sent'; issue: number; link: string | null}
  | {status: 'reported-before'; issue: number}
  /** The Report stays in the dialog to copy, never queued. */
  | {
      status: 'not-sent'
      request: ReportRequest
      reason: NotSentReason
      copied: boolean
      refusal: string | null
    }

export type ReportEvent =
  | {type: 'sendPressed'; request: ReportRequest}
  | {type: 'answered'; result: ReportSendResult}
  | {type: 'refused'; error: string}
  | {type: 'copied'}

export const initialReport: ReportState = {status: 'editing', refusal: null}

function answered(
  {request}: Extract<ReportState, {status: 'sending'}>,
  {result}: {result: ReportSendResult}
): ReportState {
  switch (result.status) {
    case 'sent':
      return {status: 'sent', issue: result.issue, link: result.link}
    case 'reported-before':
      return {status: 'reported-before', issue: result.issue}
    case 'not-sent':
      return {
        status: 'not-sent',
        request,
        reason: result.reason,
        copied: false,
        refusal: null,
      }
    default:
      throw new Error('Unknown send result.')
  }
}

const transitions = {
  editing: {
    sendPressed: (state, {request}) =>
      sendBlocker(request) === null ? {status: 'sending', request} : state,
  },
  sending: {
    answered,
    refused: (_, {error}) => ({status: 'editing', refusal: error}),
  },
  sent: {},
  'reported-before': {},
  'not-sent': {
    copied: state => ({...state, copied: true, refusal: null}),
    refused: (state, {error}) => ({...state, copied: false, refusal: error}),
  },
} satisfies Transitions<ReportState, ReportEvent>

export const reportTransition = machine<ReportState, ReportEvent>(transitions)
