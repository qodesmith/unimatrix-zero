import type {KnownCapabilities} from '#modules/connections/main'
import type {McpServerEntry} from '@uz/contract/mcp-servers'
import type {McpServerStatus, ProviderId} from '@uz/contract/providers'

import {Refusal, bridge, useCommand} from '#modules/bridge/main'
import {useProviderCapabilities} from '#modules/connections/main'
import {Group, Toggle} from '#modules/settings/main'
import {useStateMachine} from '#modules/state-machine/main'
import {Button} from '#shadcn/ui/button'
import {PROVIDER_NAMES, ProviderIdSchema} from '@uz/contract/providers'

import {cancelSignIn, signIn} from '../sign-in/actions'
import {initialSignIn, signInTransition} from '../sign-in/machine'
import {
  useMcpServerStatus,
  useMcpServers,
  useMissingProgram,
} from '../use-mcp-servers'
import {sseNote, whatItRuns} from '../words'
import {MissingProgram} from './MissingProgram'

interface TreeMcpServersProps {
  treeId: string
  /** The ids switched on in this Tree. */
  mcpServerIds: string[]
}

export function TreeMcpServers({treeId, mcpServerIds}: TreeMcpServersProps) {
  const entries = useMcpServers()
  const status = useMcpServerStatus()
  const missingProgram = useMissingProgram()
  const known = useProviderCapabilities()
  const setServer = useCommand()

  function switchServer(serverId: string, on: boolean) {
    void setServer.run({type: 'tree.set-mcp-server', treeId, serverId, on})
  }

  return (
    <Group legend="MCP servers">
      {entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No MCP servers yet. Add them in Settings → Tools, then turn them on
          here.
        </p>
      ) : (
        entries.map(entry => {
          const switchedOn = mcpServerIds.includes(entry.id)

          return (
            <div key={entry.id} className="flex flex-col gap-1">
              <Toggle
                label={entry.name}
                description={
                  <span className="font-mono text-xs break-all">
                    {whatItRuns(entry.transport)}
                  </span>
                }
                checked={switchedOn}
                onChange={on => switchServer(entry.id, on)}
              />
              {/* A status is kept per Provider, not per Tree, so it shows only where this Tree has the server on. */}
              <ServerNotes
                entry={entry}
                status={
                  switchedOn
                    ? status.filter(server => server.serverId === entry.id)
                    : []
                }
                known={known}
                missingProgram={missingProgram(entry.id)}
                onTurnOff={
                  switchedOn ? () => switchServer(entry.id, false) : null
                }
              />
            </div>
          )
        })
      )}
      <Refusal error={setServer.error} />
    </Group>
  )
}

interface ServerNotesProps {
  entry: McpServerEntry
  status: McpServerStatus[]
  known: KnownCapabilities[]
  missingProgram: string | null
  /** Null on a row switched off in this Tree. */
  onTurnOff: (() => void) | null
}

function ServerNotes({
  entry,
  status,
  known,
  missingProgram,
  onTurnOff,
}: ServerNotesProps) {
  const byProvider = ProviderIdSchema.options.flatMap(
    provider => status.find(server => server.provider === provider) ?? []
  )

  const sseText = entry.transport.type === 'sse' ? sseNote(known) : null

  return (
    <div className="flex flex-col gap-1 pl-11 text-sm">
      {sseText !== null && <p className="text-muted-foreground">{sseText}</p>}
      {missingProgram !== null && (
        <div className="flex flex-wrap items-center gap-2">
          <MissingProgram name={entry.name} program={missingProgram} />
          {onTurnOff && (
            <Button variant="outline" size="sm" onClick={onTurnOff}>
              Turn off in this Tree
            </Button>
          )}
        </div>
      )}
      {byProvider.map(server => {
        const provider = PROVIDER_NAMES[server.provider]

        if (server.status === 'needs-sign-in') {
          const canSignIn = known.some(
            ({provider: id, capabilities}) =>
              id === server.provider && capabilities.mcpOAuth
          )

          return canSignIn ? (
            <SignIn
              key={server.provider}
              entry={entry}
              provider={server.provider}
            />
          ) : (
            <p key={server.provider} className="text-muted-foreground">
              {signInNeeded(server.provider, entry)}
            </p>
          )
        }

        if (server.status === 'failed') {
          return (
            <p key={server.provider} className="text-destructive">
              {server.message === undefined
                ? `${entry.name} couldn’t start on ${provider}.`
                : `${entry.name} couldn’t start on ${provider}: ${server.message}`}
            </p>
          )
        }

        return null
      })}
    </div>
  )
}

function signInNeeded(provider: ProviderId, entry: McpServerEntry) {
  return `${PROVIDER_NAMES[provider]} needs you to sign in to ${entry.name}.`
}

interface SignInProps {
  entry: McpServerEntry
  provider: ProviderId
}

function SignIn({entry, provider}: SignInProps) {
  const [state, send] = useStateMachine({
    transition: signInTransition,
    initial: initialSignIn,
  })

  function start() {
    if (signInTransition(state, {type: 'clicked'}) === state) return

    send({type: 'clicked'})
    void signIn({
      run: async () =>
        bridge().send({
          type: 'mcp-server.sign-in',
          serverId: entry.id,
          provider,
        }),
      send,
    })
  }

  function cancel() {
    if (signInTransition(state, {type: 'canceled'}) === state) return

    void cancelSignIn({
      run: async () =>
        bridge().send({
          type: 'mcp-server.cancel-sign-in',
          serverId: entry.id,
          provider,
        }),
      send,
    })
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-muted-foreground">
          {state.status === 'waiting'
            ? 'Finish signing in on the page that opened in your browser.'
            : signInNeeded(provider, entry)}
        </p>
        <Button
          variant="outline"
          size="sm"
          disabled={state.status === 'waiting'}
          onClick={start}
        >
          Sign in
        </Button>
        {state.status === 'waiting' && (
          <Button variant="ghost" size="sm" onClick={cancel}>
            Cancel
          </Button>
        )}
      </div>
      <Refusal
        error={
          state.status === 'refused'
            ? `Signing in didn’t finish: ${state.error}`
            : null
        }
      />
    </div>
  )
}
