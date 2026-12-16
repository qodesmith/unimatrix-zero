import type {
  ModelChoice,
  ProviderId,
  ProviderStatus,
} from '@uz/contract/providers'
import type {Reply, RunFailure} from '@uz/contract/turns'

import {useConnections, useProviderStatus} from '#modules/connections/main'
import {useOffer} from '#modules/models/main'
import {useNow} from '#modules/now/main'
import {useOnline} from '#modules/online/main'
import {Button} from '#shadcn/ui/button'

import {useReplyRun} from '../reply-run/use-reply-run'
import {useReply} from '../use-live-reply'
import {
  describeFailure,
  retriesOffered,
  retryHeldBecause,
  retryHeldForSignIn,
} from './failure-words'

interface HeldWordsProps {
  provider: ProviderId
  words: string
  opensSignIn: boolean
}

function HeldWords({provider, words, opensSignIn}: HeldWordsProps) {
  const {openSignInAgain} = useConnections()

  if (!opensSignIn) {
    return <span className="text-xs text-muted-foreground">{words}</span>
  }

  return (
    <Button
      size="xs"
      variant="link"
      className="h-auto px-0 text-xs font-normal text-muted-foreground"
      onClick={() => void openSignInAgain(provider)}
    >
      {words}
    </Button>
  )
}

interface RetryOption {
  label: string
  provider: ProviderId
  status: ProviderStatus['status'] | null
  held: string | null
  model?: ModelChoice
}

function retryOption(
  online: boolean,
  option: Omit<RetryOption, 'held'>
): RetryOption {
  return {
    ...option,
    held: retryHeldBecause(online, option.status, option.provider),
  }
}

function useRetryOptions(reply: Reply, failure: RunFailure | null) {
  const online = useOnline()
  const offered = retriesOffered(failure, useNow())
  const offer = useOffer(offered.retryWith ? reply.provider : null)
  const ownStatus = useProviderStatus(reply.provider)
  const offerStatus = useProviderStatus(offer?.provider ?? reply.provider)
  const options: RetryOption[] = []

  if (offer) {
    const {provider, model, name} = offer

    options.push(
      retryOption(online, {
        label: `Retry with ${name}`,
        provider,
        status: offerStatus,
        model: {provider, model},
      })
    )
  }

  if (offered.retry) {
    options.push(
      retryOption(online, {
        label: 'Retry',
        provider: reply.provider,
        status: ownStatus,
      })
    )
  }

  return {online, options}
}

/** Offline holds both the same way, so it is said once. */
function heldOnce(options: RetryOption[]) {
  return options.flatMap((option, at) => {
    const {held} = option

    return held && options.findIndex(one => one.held === held) === at
      ? [{...option, held}]
      : []
  })
}

function RetryControls({
  reply,
  failure,
}: {
  reply: Reply
  failure: RunFailure | null
}) {
  const {state, retry} = useReplyRun(reply.treeId, reply.id)
  const {online, options} = useRetryOptions(reply, failure)
  const held = heldOnce(options)

  if (options.length === 0) return null

  return (
    <div className="flex flex-wrap items-center gap-3">
      {options.map(option => (
        <Button
          key={option.label}
          size="sm"
          variant="outline"
          className="h-6 px-2 text-xs"
          disabled={option.held !== null || state.status === 'retrying'}
          onClick={() => retry(option.model)}
        >
          {option.label}
        </Button>
      ))}
      {held.map(option => (
        <HeldWords
          key={option.label}
          provider={option.provider}
          words={option.held}
          opensSignIn={retryHeldForSignIn(online, option.status)}
        />
      ))}
      {held.length === 0 && state.status === 'retryRefused' && (
        <span className="text-xs text-destructive">{state.error}</span>
      )}
    </div>
  )
}

/** The AI never saw a failed exchange, so neither its Prompt nor its text shows. */
export function FailedChip({reply}: {reply: Reply}) {
  const {failure} = useReply(reply)
  const now = useNow()

  return (
    <div
      role="group"
      aria-label="Failed Reply"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-destructive bg-card px-3.5 py-2 text-xs shadow-sm"
    >
      <span className="font-medium text-destructive">Failed</span>
      {failure && (
        <span className="text-destructive">
          {describeFailure(failure, reply.provider, now)}
        </span>
      )}
      <RetryControls reply={reply} failure={failure} />
    </div>
  )
}
