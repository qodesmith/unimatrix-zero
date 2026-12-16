import type {CommandOutcome, CommandType} from '@uz/contract/commands'

import {Refusal, bridge} from '#modules/bridge/main'
import {Group} from '#modules/settings/main'
import {Button} from '#shadcn/ui/button'
import {FieldDescription} from '#shadcn/ui/field'
import {useState} from 'react'

type Note = {said: string | null} | {refused: string}

/** Main renders, copies and saves the text; the window never holds it. */
export function DiagnosticsSection() {
  const [note, setNote] = useState<Note>({said: null})

  function showNote<T extends CommandType>(
    outcome: CommandOutcome<T>,
    said: string | null
  ) {
    setNote(outcome.ok ? {said} : {refused: outcome.error.message})
  }

  async function copy() {
    showNote(await bridge().send({type: 'diagnostics.copy'}), 'Copied')
  }

  async function exportToFile() {
    const outcome = await bridge().send({type: 'diagnostics.export'})

    showNote(outcome, outcome.ok && outcome.value.saved ? 'Saved' : null)
  }

  async function clear() {
    showNote(await bridge().send({type: 'diagnostics.clear'}), 'Cleared')
  }

  return (
    <Group
      legend="Diagnostics"
      reachNote="A record of recent errors in Unimatrix Zero, kept only on this computer. It never holds your conversations, files or Settings."
    >
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => void copy()}>
          Copy diagnostics
        </Button>
        <Button variant="outline" onClick={() => void exportToFile()}>
          Export diagnostics…
        </Button>
        <Button variant="outline" onClick={() => void clear()}>
          Clear diagnostics
        </Button>
      </div>
      <p role="status" className="text-sm text-muted-foreground">
        {'said' in note ? note.said : null}
      </p>
      <Refusal error={'refused' in note ? note.refused : null} />
      <FieldDescription>
        Reports go to a GitHub issue. The app keeps no copy beyond Diagnostics,
        and the relay keeps nothing.
      </FieldDescription>
    </Group>
  )
}
