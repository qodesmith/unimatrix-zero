import {Refusal, useCommand} from '#modules/bridge/main'
import {Group, Toggle} from '#modules/settings/main'

import {useMcpServers} from '../use-mcp-servers'
import {whatItRuns} from '../words'
import {ServerNotes} from './ServerNotes'

interface TreeMcpServersProps {
  treeId: string
  mcpServerIds: string[]
}

export function TreeMcpServers({treeId, mcpServerIds}: TreeMcpServersProps) {
  const entries = useMcpServers()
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
              <ServerNotes
                server={entry}
                switchedOn={switchedOn}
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
