import type {Report} from '@uz/contract/reports'

import {RelayAnswerSchema} from '@uz/contract/reports'

export type Fetch = (url: string, init: RequestInit) => Promise<Response>

export type RelayOutcome =
  | {status: 'filed'; issue: number}
  | {status: 'refused'}
  | {status: 'unreachable'}

/** Long enough for the relay to search and file on GitHub. */
export const RELAY_TIMEOUT_MS = 20_000

async function answerOf(response: Response): Promise<RelayOutcome> {
  if (!response.ok) return {status: 'refused'}

  try {
    const answer = RelayAnswerSchema.safeParse(await response.json())

    return answer.success
      ? {status: 'filed', issue: answer.data.issue}
      : {status: 'refused'}
  } catch {
    return {status: 'refused'}
  }
}

/** A 429 and any answer that isn't an issue number are a refusal. */
export async function postReport(
  fetch: Fetch,
  relay: string,
  report: Report,
  timeoutMs: number
): Promise<RelayOutcome> {
  let response: Response

  try {
    response = await fetch(relay, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(report),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch {
    return {status: 'unreachable'}
  }

  return answerOf(response)
}
