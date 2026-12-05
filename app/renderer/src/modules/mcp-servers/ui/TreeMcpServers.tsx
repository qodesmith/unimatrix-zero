import type {McpServerEntry} from '@uz/contract/mcp-servers'
import type {McpServerStatus, ProviderId} from '@uz/contract/providers'

import {Refusal, bridge, useCommand} from '#modules/bridge/main'
import {Group, Toggle} from '#modules/settings/main'
import {useStateMachine} from '#modules/state-machine/main'
import {Button} from '#shadcn/ui/button'
import {PROVIDER_NAMES, ProviderIdSchema} from '@uz/contract/providers'

import {cancelSignIn, signIn} from '../sign-in/actions'
import {initialSignIn, signInTransition} from '../sign-in/machine'
import {useMcpServerStatus, useMcpServers} from '../use-mcp-servers'
import {CLAUDE_ONLY, whatItRuns} from '../words'

interface TreeMcpServersProps {
  treeId: string
  /** The ids switched on in this Tree. */
  mcpServerIds: string[]
}

export function TreeMcpServers({treeId, mcpServerIds}: TreeMcpServersProps) {
  const entries = useMcpServers()
  const status = useMcpServerStatus()
  const setServer = useCommand()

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
                onChange={on =>
                  void setServer.run({
                    type: 'tree.set-mcp-server',
                    treeId,
                    serverId: entry.id,
                    on,
                  })
                }
              />
              {/* A status is kept per Provider, not per Tree, so it shows only where this Tree has the server on. */}
              <ServerNotes
                entry={entry}
                status={
                  switchedOn
                    ? status.filter(known => known.serverId === entry.id)
                    : []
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
}

function ServerNotes({entry, status}: ServerNotesProps) {
  const byProvider = ProviderIdSchema.options.flatMap(
    provider => status.find(known => known.provider === provider) ?? []
  )

  return (
    <div className="flex flex-col gap-1 pl-11 text-sm">
      {entry.transport.type === 'sse' && (
        <p className="text-muted-foreground">{CLAUDE_ONLY}</p>
      )}
      {byProvider.map(known => {
        const provider = PROVIDER_NAMES[known.provider]

        if (known.status === 'needs-sign-in') {
          return (
            <SignIn
              key={known.provider}
              entry={entry}
              provider={known.provider}
            />
          )
        }

        if (known.status === 'failed') {
          return (
            <p key={known.provider} className="text-destructive">
              {known.message === undefined
                ? `${entry.name} couldn’t start on ${provider}.`
                : `${entry.name} couldn’t start on ${provider}: ${known.message}`}
            </p>
          )
        }

        return null
      })}
    </div>
  )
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
            : `${PROVIDER_NAMES[provider]} needs you to sign in to ${entry.name}.`}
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
