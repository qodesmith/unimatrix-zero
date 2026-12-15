import type {Inbox} from '#modules/inbox/main'
import type {SignInRequest} from '@uz/contract/host'
import type {
  ProviderId,
  SignInFinished,
  SignInUpdate,
} from '@uz/contract/providers'
import type {DownloadProgress} from '@uz/vendor-program'

import {createInbox} from '#modules/inbox/main'
import {
  PROVIDER_NAMES,
  SIGN_IN_CANCELED,
  signInFailed,
} from '@uz/contract/providers'
import {GIB, formatSize} from '@uz/contract/sizes'
import {NotEnoughSpace} from '@uz/vendor-program'

export type UserInput =
  | {kind: 'page-opened'}
  | {kind: 'code'; code: string}
  | {kind: 'cancel'}

export interface Attempt<Input extends object> {
  inbox: Inbox<Input | UserInput>
  signal: AbortSignal
  canceled: () => boolean
}

function noSpace(provider: ProviderId, {needed, free}: NotEnoughSpace) {
  return signInFailed(
    'no-space',
    `Downloading ${PROVIDER_NAMES[provider]} needs ${formatSize(needed)} free, with ${formatSize(GIB)} to spare, and only ${formatSize(free)} is free. Free up space, then try again.`
  )
}

/** The update to end with on a failed download or a cancel; null once ready. */
export async function* getReady(
  attempt: Pick<Attempt<object>, 'canceled'>,
  download: AsyncIterable<DownloadProgress>,
  provider: ProviderId
): AsyncGenerator<SignInUpdate, SignInFinished | null> {
  yield {type: 'SIGN_IN_STEP', step: 'get-ready'}

  try {
    for await (const progress of download) {
      yield {type: 'SIGN_IN_STEP', step: 'get-ready', progress}
    }
  } catch (error) {
    if (attempt.canceled()) return SIGN_IN_CANCELED

    if (error instanceof NotEnoughSpace) return noSpace(provider, error)

    return signInFailed(
      'download-failed',
      error instanceof Error ? error.message : String(error)
    )
  }

  return attempt.canceled() ? SIGN_IN_CANCELED : null
}

export function createSignIn<Input extends object>(
  connect: (
    attempt: Attempt<Input>,
    request: SignInRequest
  ) => AsyncGenerator<SignInUpdate>
) {
  let current: {attempt: Attempt<Input>; abort: AbortController} | null = null

  async function* signIn(request: SignInRequest): AsyncGenerator<SignInUpdate> {
    const abort = new AbortController()
    const {signal} = abort

    const go = {
      attempt: {
        inbox: createInbox<Input | UserInput>(),
        signal,
        canceled: () => signal.aborted,
      },
      abort,
    }

    current = go

    try {
      yield* connect(go.attempt, request)
    } finally {
      if (current === go) current = null
    }
  }

  return {
    signIn,
    signInPageOpened: () => current?.attempt.inbox.push({kind: 'page-opened'}),
    submitSignInCode: (code: string) =>
      current?.attempt.inbox.push({kind: 'code', code}),
    cancelSignIn: () => {
      current?.abort.abort()
      current?.attempt.inbox.push({kind: 'cancel'})
    },
  }
}
