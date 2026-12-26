import type {ProviderId} from '@uz/contract/providers'

import {Button} from '#shadcn/ui/button'
import {ProviderIdSchema} from '@uz/contract/providers'
import {cn} from 'cn'

import {anyConnected} from '../cards'
import {
  useCard,
  useConnectionActions,
  useConnectionsState,
  useWaitingFor,
} from '../use-connections'
import {ProviderCard} from './ProviderCard'

function ConnectionCard({provider}: {provider: ProviderId}) {
  const connections = useConnectionActions()

  return (
    <ProviderCard
      provider={provider}
      card={useCard(provider)}
      waitingFor={useWaitingFor(provider)}
      connect={() => void connections.connect(provider)}
      cancel={() => void connections.cancel(provider)}
      openPage={() => void connections.openPage(provider)}
      submitCode={code => void connections.submitCode(provider, code)}
    />
  )
}

export function Connections({onStart}: {onStart?: () => void}) {
  const connected = useConnectionsState(anyConnected)

  return (
    <div
      className={cn(
        'flex w-full flex-col gap-8',
        onStart && 'min-h-full items-center bg-background p-8'
      )}
    >
      {onStart && (
        <div className="max-w-xl text-center">
          <p className="mb-4 text-lg text-muted-foreground">
            Talk with Claude or ChatGPT, and branch any conversation into as
            many directions as you like. It uses the plan you already pay for.
          </p>
          <h1 className="text-3xl font-bold">
            Connect the AI you already pay for
          </h1>
          <p className="mt-2 text-muted-foreground">
            One is enough to start. You can connect the other any time.
          </p>
        </div>
      )}
      <div
        className={cn(
          'flex flex-wrap items-start gap-6',
          onStart && 'justify-center'
        )}
      >
        {ProviderIdSchema.options.map(provider => (
          <ConnectionCard key={provider} provider={provider} />
        ))}
      </div>
      {onStart && (
        <Button size="lg" disabled={!connected} onClick={onStart}>
          Start chatting →
        </Button>
      )}
    </div>
  )
}
