import type {Card} from '../cards'
import type {ProviderId} from '@uz/contract/providers'
import type {ComponentType} from 'react'

import {Badge} from '#shadcn/ui/badge'
import {Separator} from '#shadcn/ui/separator'
import {Tabs, TabsContent, TabsList, TabsTrigger} from '#shadcn/ui/tabs'
import {PROVIDER_NAMES, ProviderIdSchema} from '@uz/contract/providers'
import {cn} from 'cn'

import {ABOUT} from '../about'
import {
  useCanRemove,
  useCard,
  useConnectionActions,
  useWaitingFor,
} from '../use-connections'
import {AccountActions} from './AccountActions'
import {Connect} from './ProviderCard'

interface ProviderTabsProps {
  providerSettings: ComponentType<{provider: ProviderId}>
  usage: ComponentType<{provider: ProviderId}>
}

export function ProviderTabs({
  providerSettings: ProviderSettings,
  usage: Usage,
}: ProviderTabsProps) {
  return (
    <Tabs defaultValue={ProviderIdSchema.options[0]} className="gap-6">
      <TabsList variant="line" className="w-full justify-start border-b">
        {ProviderIdSchema.options.map(provider => (
          <ProviderTab key={provider} provider={provider} />
        ))}
      </TabsList>
      {ProviderIdSchema.options.map(provider => (
        <TabsContent
          key={provider}
          value={provider}
          className="flex flex-col gap-6"
        >
          <Connection provider={provider} usage={Usage} />
          <Separator />
          <ProviderSettings provider={provider} />
        </TabsContent>
      ))}
    </Tabs>
  )
}

function ProviderTab({provider}: {provider: ProviderId}) {
  const connected = useCard(provider).kind === 'connected'

  return (
    <TabsTrigger value={provider} className="flex-none px-3">
      <span aria-hidden>{ABOUT[provider].mark}</span>
      {PROVIDER_NAMES[provider]}
      <span
        aria-hidden
        className={cn(
          'size-2 rounded-full',
          connected ? 'bg-success' : 'bg-muted-foreground/40'
        )}
      />
    </TabsTrigger>
  )
}

function Connection({
  provider,
  usage: Usage,
}: Pick<ProviderTabsProps, 'usage'> & {provider: ProviderId}) {
  const connections = useConnectionActions()
  const card = useCard(provider)
  const waitingFor = useWaitingFor(provider)
  const removable = useCanRemove(provider)

  return (
    <>
      {card.kind === 'connected' ? (
        <Account provider={provider} card={card} />
      ) : (
        <Connect
          provider={provider}
          card={card}
          waitingFor={waitingFor}
          connect={() => void connections.connect(provider)}
          cancel={() => void connections.cancel(provider)}
          openPage={() => void connections.openPage(provider)}
          submitCode={code => void connections.submitCode(provider, code)}
        />
      )}
      {card.kind === 'connected' && <Usage provider={provider} />}
      <AccountActions
        provider={provider}
        signOut={card.kind === 'connected'}
        remove={removable}
      />
    </>
  )
}

function Account({
  provider,
  card,
}: {
  provider: ProviderId
  card: Extract<Card, {kind: 'connected'}>
}) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-lg bg-muted/50 px-4 py-3">
      <div className="flex min-w-0 flex-col">
        <span className="font-medium">Account</span>
        <span className="truncate text-muted-foreground">
          {card.account.email} · {PROVIDER_NAMES[provider]} {card.account.plan}
        </span>
      </div>
      <Badge variant="outline" className="gap-1.5 text-muted-foreground">
        <span aria-hidden className="size-2 rounded-full bg-success" />
        Connected
      </Badge>
    </div>
  )
}
