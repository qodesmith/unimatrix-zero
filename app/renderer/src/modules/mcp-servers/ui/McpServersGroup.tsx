import type {AdditionState} from '../addition/machine'
import type {McpServerEntry} from '@uz/contract/mcp-servers'

import {Refusal, bridge, useCommand} from '#modules/bridge/main'
import {useProviderCapabilities} from '#modules/connections/main'
import {Group, Toggle} from '#modules/settings/main'
import {useDialogCommand} from '#modules/system-prompts/main'
import {Button} from '#shadcn/ui/button'
import {useId} from 'react'

import {toastAdded} from '../added-toast'
import {useAddition} from '../addition/use-addition'
import {useMcpServers, useMissingProgram} from '../use-mcp-servers'
import {SOURCE_NAMES, droppedText, sseNote, whatItRuns} from '../words'
import {DeleteServerDialog} from './DeleteServerDialog'
import {MissingProgram} from './MissingProgram'
import {ReviewDialog} from './ReviewDialog'
import {ServerFormDialog} from './ServerFormDialog'

interface McpServersGroupProps {
  /** The Tree open behind Settings, if any. */
  openTreeId: string | null
}

export function McpServersGroup({openTreeId}: McpServersGroupProps) {
  const entries = useMcpServers()
  const missingProgram = useMissingProgram()
  const sseText = sseNote(useProviderCapabilities())

  const addition = useAddition((added, dropped) =>
    toastAdded({entries: added, dropped, openTreeId})
  )

  const {state} = addition
  const busy = isBusy(state)

  return (
    <Group
      legend="MCP servers"
      reachNote="Editing an entry reaches every Tree that uses it. ‘On in new Trees’ affects only Trees created later."
    >
      <div className="flex flex-col gap-3">
        {entries.map(entry => (
          <ServerEntry
            key={entry.id}
            entry={entry}
            sseText={entry.transport.type === 'sse' ? sseText : null}
            missingProgram={missingProgram(entry.id)}
          />
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={addition.add}>
          Add MCP server
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => addition.importFrom('claude-code')}
        >
          Import from Claude Code
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => addition.importFrom('codex')}
        >
          Import from Codex
        </Button>
      </div>
      <AdditionNote state={state} />
      <ServerFormDialog
        open={dialogStep(state) === 'form'}
        draft={
          state.status === 'drafting' && state.draft ? state.draft : undefined
        }
        running={state.status === 'adding'}
        error={state.status === 'refused' ? state.error : null}
        onCancel={addition.cancel}
        onSubmit={addition.submit}
      />
      <ReviewDialog
        open={dialogStep(state) === 'review'}
        {...reviewed(state)}
        running={state.status === 'adding'}
        error={state.status === 'refused' ? state.error : null}
        onCancel={addition.cancel}
        onConfirm={addition.confirm}
      />
    </Group>
  )
}

function dialogStep(state: AdditionState) {
  switch (state.status) {
    case 'drafting':
      return 'form'
    case 'reviewing':
      return 'review'
    case 'adding':
    case 'refused':
      return state.step
    case 'idle':
    case 'failed':
    case 'foundNothing':
    case 'importing':
      return null
    default:
      throw new Error('Unknown addition state.')
  }
}

function reviewed(state: AdditionState) {
  switch (state.status) {
    case 'reviewing':
    case 'adding':
    case 'refused':
      return {servers: state.servers, dropped: state.dropped}
    case 'idle':
    case 'failed':
    case 'foundNothing':
    case 'drafting':
    case 'importing':
      return {servers: [], dropped: []}
    default:
      throw new Error('Unknown addition state.')
  }
}

function isBusy(state: AdditionState) {
  switch (state.status) {
    case 'importing':
    case 'adding':
      return true
    case 'idle':
    case 'failed':
    case 'foundNothing':
    case 'drafting':
    case 'reviewing':
    case 'refused':
      return false
    default:
      throw new Error('Unknown addition state.')
  }
}

function AdditionNote({state}: {state: AdditionState}) {
  switch (state.status) {
    case 'failed':
      return <Refusal error={state.error} />
    case 'foundNothing':
      return <FoundNothing {...state} />
    case 'idle':
    case 'drafting':
    case 'importing':
    case 'reviewing':
    case 'adding':
    case 'refused':
      return null
    default:
      throw new Error('Unknown addition state.')
  }
}

function FoundNothing({
  from,
  file,
  dropped,
}: Extract<AdditionState, {status: 'foundNothing'}>) {
  const found =
    file === null
      ? `${SOURCE_NAMES[from]} isn’t set up on this computer, so there was nothing to import.`
      : `Found no MCP servers to add in ${file}.`

  const projectsSkipped =
    from === 'claude-code' && file !== null
      ? 'Servers Claude Code keeps for a single project aren’t imported.'
      : null

  return (
    <p role="status" className="text-sm text-muted-foreground">
      {[found, projectsSkipped, droppedText(dropped)].filter(Boolean).join(' ')}
    </p>
  )
}

interface ServerEntryProps {
  entry: McpServerEntry
  sseText: string | null
  missingProgram: string | null
}

function ServerEntry({entry, sseText, missingProgram}: ServerEntryProps) {
  const headingId = useId()
  const onInNewTrees = useCommand()
  const edit = useDialogCommand()
  const deletion = useDialogCommand()

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-lg border p-4"
    >
      <div className="flex flex-col gap-1">
        <h3 id={headingId} className="text-sm font-medium">
          {entry.name}
        </h3>
        <p className="font-mono text-xs break-all text-muted-foreground">
          {whatItRuns(entry.transport)}
        </p>
        {sseText !== null && (
          <p className="text-sm text-muted-foreground">{sseText}</p>
        )}
        {missingProgram !== null && (
          <MissingProgram name={entry.name} program={missingProgram} />
        )}
      </div>
      <Toggle
        label="On in new Trees"
        description="Each Tree you make from now on starts with it on."
        checked={entry.onInNewTrees}
        onChange={on =>
          void onInNewTrees.run({
            type: 'mcp-server.set-on-in-new-trees',
            id: entry.id,
            on,
          })
        }
      />
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={edit.ask}>
          Edit
        </Button>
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
      <ServerFormDialog
        open={edit.open}
        initial={entry}
        running={edit.running}
        error={edit.error}
        onCancel={edit.cancel}
        onSubmit={draft =>
          edit.confirm(async () =>
            bridge().send({type: 'mcp-server.update', id: entry.id, ...draft})
          )
        }
      />
      <DeleteServerDialog
        name={entry.name}
        open={deletion.open}
        running={deletion.running}
        error={deletion.error}
        onCancel={deletion.cancel}
        onConfirm={() =>
          deletion.confirm(async () =>
            bridge().send({type: 'mcp-server.delete', id: entry.id})
          )
        }
      />
    </section>
  )
}
