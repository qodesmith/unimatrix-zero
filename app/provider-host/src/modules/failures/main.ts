import type {
  SDKAssistantMessageError,
  TerminalReason,
} from '@anthropic-ai/claude-agent-sdk'
import type {RunFailure} from '@uz/contract/turns'

import {z} from 'zod'

const DISK_FULL = /ENOSPC|no space left|disk (?:is )?full/i

/** OpenAI's wording, assumed the same for Claude Code; no typed code marks it. */
const NEEDS_APP_UPDATE = /requires a newer version of (?:Codex|Claude Code)\b/i

/** Codex counts chars as Unicode code points, summed over the request's text. */
export const RefusalSchema = z.looseObject({
  input_error_code: z.string().optional(),
  max_chars: z.number().int().nonnegative().optional().catch(undefined),
  actual_chars: z.number().int().nonnegative().optional().catch(undefined),
})

type Refusal = z.infer<typeof RefusalSchema>

export class RequestRefused extends Error {
  readonly data: Refusal | undefined

  constructor(message: string, data: Refusal | undefined) {
    super(message)
    this.data = data
  }
}

/** A throttle or an overload: the server answered, so the connection is fine. */
export function isBusyStatus(status: number | null) {
  return status === 429 || status === 529
}

export interface ClaudeSignals {
  terminalReason?: TerminalReason | undefined
  apiErrorStatus?: number | null | undefined
  retryStatus?: number | null | undefined
  assistantError?: SDKAssistantMessageError | undefined
  rejectedLimit?: {resetsAt?: number | undefined} | undefined
  compactionFailed?: boolean | undefined
}

export interface CodexSignals {
  codexErrorInfo?: unknown
  retryErrorInfo?: unknown
  resetsAt?: number | undefined
}

const NoStatusSchema = z.looseObject({httpStatusCode: z.null()})

const StreamLostSchema = z.looseObject({
  responseStreamDisconnected: NoStatusSchema,
})

const ConnectFailedSchema = z.looseObject({
  httpConnectionFailed: NoStatusSchema,
})

const ThrottledSchema = z.looseObject({
  responseTooManyFailedAttempts: z.looseObject({
    httpStatusCode: z.literal(429),
  }),
})

const CLAUDE_ACCOUNT_FAILURES: Partial<
  Record<SDKAssistantMessageError, RunFailure['code']>
> = {
  authentication_failed: 'signed-out',
  oauth_org_not_allowed: 'org-not-allowed',
  account_on_hold: 'account-on-hold',
  verification_required: 'needs-verification',
}

/**
 * Typed in Codex's protocol; the pinned Codex sends neither (`signed-out` in
 * codex-driver).
 */
const UnauthorizedSchema = z.union([
  z.literal('unauthorized'),
  z.record(z.string(), z.looseObject({httpStatusCode: z.literal(401)})),
])

const CODEX_LIMITS: unknown[] = ['usageLimitExceeded', 'rateLimitExceeded']

function limitReached(message: string, resetsAt?: number): RunFailure {
  return resetsAt === undefined
    ? {code: 'limit-reached', message}
    : {
        code: 'limit-reached',
        message,
        resetsAt: new Date(resetsAt * 1000).toISOString(),
      }
}

function byWording(message: string): RunFailure {
  if (NEEDS_APP_UPDATE.test(message)) return {code: 'needs-app-update', message}

  if (DISK_FULL.test(message)) return {code: 'disk-full', message}

  return {code: 'provider-error', message}
}

/** A failure that came with no typed fields, such as a throw. */
export function failureOf(message: string, refusal?: Refusal): RunFailure {
  if (refusal?.input_error_code !== 'input_too_large') return byWording(message)

  return refusal.actual_chars !== undefined && refusal.max_chars !== undefined
    ? {
        code: 'too-long',
        message,
        promptChars: refusal.actual_chars,
        maxPromptChars: refusal.max_chars,
      }
    : {code: 'too-long', message}
}

export function claudeFailureOf(
  message: string,
  signals: ClaudeSignals
): RunFailure {
  const {terminalReason, rejectedLimit, assistantError} = signals

  const accountCode =
    assistantError === undefined
      ? undefined
      : CLAUDE_ACCOUNT_FAILURES[assistantError]

  if (accountCode) return {code: accountCode, message}

  if (terminalReason === 'prompt_too_long') return {code: 'too-long', message}

  if (rejectedLimit) return limitReached(message, rejectedLimit.resetsAt)

  if (signals.assistantError === 'billing_error') return limitReached(message)

  // A failed Compaction is worth a Retry whatever failed it: a refused
  // connection and a 500 send the same fields.
  if (terminalReason === 'blocking_limit') {
    return signals.compactionFailed
      ? {code: 'connection-lost', message}
      : {code: 'too-long', message}
  }

  if (
    terminalReason === 'api_error' &&
    signals.apiErrorStatus === null &&
    signals.retryStatus === null
  ) {
    return {code: 'connection-lost', message}
  }

  return byWording(message)
}

export function codexFailureOf(
  message: string,
  {codexErrorInfo, retryErrorInfo, resetsAt}: CodexSignals
): RunFailure {
  if (codexErrorInfo === 'contextWindowExceeded') {
    return {code: 'too-long', message}
  }

  if (UnauthorizedSchema.safeParse(codexErrorInfo).success) {
    return {code: 'signed-out', message}
  }

  if (
    CODEX_LIMITS.includes(codexErrorInfo) ||
    ThrottledSchema.safeParse(codexErrorInfo).success
  ) {
    return limitReached(message, resetsAt)
  }

  if (
    StreamLostSchema.safeParse(retryErrorInfo).success &&
    (codexErrorInfo === 'other' ||
      ConnectFailedSchema.safeParse(codexErrorInfo).success)
  ) {
    return {code: 'connection-lost', message}
  }

  return byWording(message)
}
