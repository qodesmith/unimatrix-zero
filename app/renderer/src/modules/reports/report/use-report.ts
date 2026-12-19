import type {ReportFor} from '../problems'
import type {ReportEvent} from './machine'
import type {
  Command,
  ReportProblem,
  ReportProblemChoice,
  ReportRequest,
} from '@uz/contract/commands'

import {bridge} from '#modules/bridge/main'
import {useStateMachine} from '#modules/state-machine/main'
import {keepPreviousData, useQuery} from '@tanstack/react-query'
import {useEffect, useState} from 'react'

import {useOpenTree} from '../open-tree'
import {newestFirst, preselected, sendBlocker} from '../problems'
import {copyReport, sendReport} from './actions'
import {initialReport, reportTransition} from './machine'

/** How long typing pauses before "Show exact text" catches up. */
const PREVIEW_DELAY_MS = 400

async function command<C extends Command>(next: C) {
  return bridge().send(next)
}

function useSettled(value: string) {
  const [settled, setSettled] = useState(value)

  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), PREVIEW_DELAY_MS)

    return () => clearTimeout(timer)
  }, [value])

  return settled
}

/** Read again each time the dialog opens, so the list is current. */
function useProblems() {
  return useQuery({
    queryKey: ['reports', 'problems'],
    gcTime: 0,
    queryFn: async () => {
      const outcome = await bridge().send({type: 'reports.problems'})

      if (!outcome.ok) throw new Error(outcome.error.message)

      return newestFirst(outcome.value.problems)
    },
  })
}

function useChoice(reportFor: ReportFor) {
  const problems = useProblems()
  const [picked, setPicked] = useState<ReportProblemChoice | null>(null)

  const choice =
    picked ?? (problems.data ? preselected(problems.data, reportFor) : null)

  const chosen =
    problems.data?.find(({fingerprint}) => fingerprint === choice) ?? null

  return {problems, choice, chosen, choose: setPicked}
}

/** Fetched as the picker and the description change, while typing pauses. */
function usePreview(
  choice: ReportProblemChoice | null,
  description: string,
  chosen: ReportProblem | null
) {
  const settled = useSettled(description)
  const openTree = useOpenTree()

  const request: ReportRequest | null =
    choice === null
      ? null
      : {problem: choice, description: settled, ...openTree}

  const query = useQuery({
    queryKey: ['reports', 'preview', request],
    enabled: request !== null,
    gcTime: 0,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      if (request === null) throw new Error('Nothing is picked yet.')

      const outcome = await bridge().send({type: 'reports.preview', ...request})

      if (!outcome.ok) throw new Error(outcome.error.message)

      return outcome.value
    },
  })

  const fresh = query.isPlaceholderData ? null : query.data

  return {
    /** Null until main answers; its own text is null with nothing to show. */
    shown: query.data ?? null,
    error: query.error?.message ?? null,
    /** Main checks the record of sent Reports; the list knows it sooner. */
    reported: fresh?.reported ?? chosen?.reported ?? null,
  }
}

export function useReport(reportFor: ReportFor) {
  const [state, dispatch] = useStateMachine({
    transition: reportTransition,
    initial: initialReport,
  })

  const {problems, choice, chosen, choose} = useChoice(reportFor)
  const [description, setDescription] = useState('')
  const preview = usePreview(choice, description, chosen)
  const openTree = useOpenTree()

  const request: ReportRequest | null =
    choice === null ? null : {problem: choice, description, ...openTree}

  function startSending() {
    if (request === null) return

    const event: ReportEvent = {type: 'sendPressed', request}

    if (reportTransition(state, event) === state) return

    dispatch(event)
    void sendReport({request, command, send: dispatch})
  }

  function copy() {
    if (state.status !== 'not-sent') return

    void copyReport({request: state.request, command, send: dispatch})
  }

  return {
    state,
    problems,
    choice,
    choose,
    description,
    describe: setDescription,
    preview: preview.shown,
    previewError: preview.error,
    reported: preview.reported,
    blocker: request === null ? null : sendBlocker(request),
    send: startSending,
    copy,
  }
}
