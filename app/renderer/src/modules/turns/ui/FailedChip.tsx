import type {ProviderId} from '@uz/contract/providers'
import type {Reply} from '@uz/contract/turns'

import {useConnections, useProviderStatus} from '#modules/connections/main'
import {useOnline} from '#modules/online/main'
import {Button} from '#shadcn/ui/button'

import {useReplyRun} from '../reply-run/use-reply-run'
import {useReply} from '../use-live-reply'
import {
  describeFailure,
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

function RetryControls({reply}: {reply: Reply}) {
  const {state, retry} = useReplyRun(reply.treeId, reply.id)
  const online = useOnline()
  const providerStatus = useProviderStatus(reply.provider)
  const held = retryHeldBecause(online, providerStatus, reply.provider)

  return (
    <div className="flex items-center gap-3">
      <Button
        size="sm"
        variant="outline"
        className="h-6 px-2 text-xs"
        disabled={held !== null || state.status === 'retrying'}
        onClick={retry}
      >
        Retry
      </Button>
      {held ? (
        <HeldWords
          provider={reply.provider}
          words={held}
          opensSignIn={retryHeldForSignIn(online, providerStatus)}
        />
      ) : (
        state.status === 'retryRefused' && (
          <span className="text-xs text-destructive">{state.error}</span>
        )
      )}
    </div>
  )
}

/** The AI never saw a failed exchange, so neither its Prompt nor its text shows. */
export function FailedChip({reply}: {reply: Reply}) {
  const {failure} = useReply(reply)

  return (
    <div
      role="group"
      aria-label="Failed Reply"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-destructive bg-card px-3.5 py-2 text-xs shadow-sm"
    >
      <span className="font-medium text-destructive">Failed</span>
      {failure && (
        <span className="text-destructive">
          {describeFailure(failure, reply.provider)}
        </span>
      )}
      {failure?.code !== 'too-long' && <RetryControls reply={reply} />}
    </div>
  )
}
