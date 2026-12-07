import type {PluginAdditionState} from '../plugin-addition/machine'
import type {PluginEntry, SkillLibrary} from '@uz/contract/skills'

import {Refusal, bridge, useCommand} from '#modules/bridge/main'
import {whatItRuns} from '#modules/mcp-servers/main'
import {Group, Toggle} from '#modules/settings/main'
import {useDialogCommand} from '#modules/system-prompts/main'
import {Button} from '#shadcn/ui/button'
import {useId} from 'react'

import {toastPluginAdded} from '../added-toast'
import {usePluginAddition} from '../plugin-addition/use-plugin-addition'
import {useSkillLibrary} from '../use-skills'
import {markedNames, toReview} from '../words'
import {ChangesToReview} from './ChangesToReview'
import {DeleteEntryDialog} from './DeleteEntryDialog'
import {LeftOutNotes} from './LeftOutNotes'
import {PluginReviewDialog} from './PluginReviewDialog'

interface PluginsGroupProps {
  openTreeId: string | null
}

export function PluginsGroup({openTreeId}: PluginsGroupProps) {
  const library = useSkillLibrary()

  const addition = usePluginAddition(entry =>
    toastPluginAdded(entry, {openTreeId, library})
  )

  const {state} = addition

  return (
    <Group
      legend="Plugins"
      reachNote="Editing an entry reaches every Tree that uses it. ‘On in new Trees’ affects only Trees created later."
    >
      <div className="flex flex-col gap-3">
        {library.plugins.map(entry => (
          <PluginItem key={entry.id} entry={entry} library={library} />
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={isBusy(state)} onClick={addition.add}>
          Add Plugin…
        </Button>
      </div>
      <Refusal error={state.status === 'failed' ? state.error : null} />
      <PluginReviewDialog
        found={reviewed(state)}
        running={state.status === 'adding'}
        error={state.status === 'refused' ? state.error : null}
        onCancel={addition.cancel}
        onConfirm={addition.confirm}
      />
    </Group>
  )
}

function reviewed(state: PluginAdditionState) {
  switch (state.status) {
    case 'reviewing':
    case 'refused':
      return state.found
    case 'adding':
      return state.reviewed ? state.found : null
    case 'idle':
    case 'failed':
    case 'reading':
      return null
    default:
      throw new Error('Unknown Plugin addition state.')
  }
}

function isBusy(state: PluginAdditionState) {
  switch (state.status) {
    case 'reading':
    case 'adding':
      return true
    case 'idle':
    case 'failed':
    case 'reviewing':
    case 'refused':
      return false
    default:
      throw new Error('Unknown Plugin addition state.')
  }
}

interface PluginItemProps {
  entry: PluginEntry
  library: SkillLibrary
}

function PluginItem({entry, library}: PluginItemProps) {
  const headingId = useId()
  const onInNewTrees = useCommand()
  const deletion = useDialogCommand()

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-lg border p-4"
    >
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 id={headingId} className="text-sm font-medium">
            {entry.name}
          </h3>
          <ChangesToReview plugin={entry} count={toReview(entry).length} />
        </div>
        <p className="font-mono text-xs break-all text-muted-foreground">
          {entry.folder}
        </p>
        {entry.missing && (
          <p className="text-sm text-destructive">
            This folder isn’t there anymore, so the Plugin is off until it’s
            back.
          </p>
        )}
        {entry.skills.length > 0 && (
          <p className="text-sm text-muted-foreground">
            Skills: {markedNames(library, entry)}
          </p>
        )}
        <LeftOutNotes entry={entry} />
        {entry.mcpServers.length > 0 && (
          <ul aria-label="MCP servers" className="flex flex-col gap-1 text-sm">
            {entry.mcpServers.map(server => (
              <li
                key={server.id}
                aria-label={server.name}
                className="flex flex-col"
              >
                <span>{server.name}</span>
                <span className="font-mono text-xs break-all text-muted-foreground">
                  {whatItRuns(server.transport)}
                </span>
              </li>
            ))}
          </ul>
        )}
        {entry.unsupported.length > 0 && (
          <p className="text-sm text-muted-foreground">
            Not used: {entry.unsupported.join('; ')}
          </p>
        )}
      </div>
      <Toggle
        label="On in new Trees"
        description="Each Tree you make from now on starts with its Skills and MCP servers on."
        checked={entry.onInNewTrees}
        onChange={on =>
          void onInNewTrees.run({
            type: 'plugin.set-on-in-new-trees',
            id: entry.id,
            on,
          })
        }
      />
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          className="ml-auto"
          onClick={deletion.ask}
        >
          Delete…
        </Button>
      </div>
      <Refusal error={onInNewTrees.error} />
      <DeleteEntryDialog
        title="Delete Plugin?"
        description={`“${entry.name}” leaves the library, and every Tree that uses it turns its Skills and MCP servers off from its next Reply. The folder stays on your computer.`}
        open={deletion.open}
        running={deletion.running}
        error={deletion.error}
        onCancel={deletion.cancel}
        onConfirm={() =>
          deletion.confirm(async () =>
            bridge().send({type: 'plugin.delete', id: entry.id})
          )
        }
      />
    </section>
  )
}
