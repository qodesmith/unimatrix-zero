import type {
  SkillFolderEntry,
  SkillLibrary,
  VendorSkillFolder,
} from '@uz/contract/skills'

import {Refusal, bridge, useCommand} from '#modules/bridge/main'
import {Group, Toggle} from '#modules/settings/main'
import {useDialogCommand} from '#modules/system-prompts/main'
import {Button} from '#shadcn/ui/button'
import {useId, useState} from 'react'

import {toastFolderAdded} from '../added-toast'
import {useSkillLibrary} from '../use-skills'
import {markedNames} from '../words'
import {DeleteEntryDialog} from './DeleteEntryDialog'
import {LeftOutNotes} from './LeftOutNotes'

interface SkillFoldersGroupProps {
  openTreeId: string | null
}

export function SkillFoldersGroup({openTreeId}: SkillFoldersGroupProps) {
  const library = useSkillLibrary()
  const [error, setError] = useState<string | null>(null)

  async function add(folder: VendorSkillFolder | null) {
    setError(null)
    const outcome = await bridge().send({type: 'skill-folder.add', folder})

    if (!outcome.ok) {
      setError(outcome.error.message)

      return
    }

    if (outcome.value.entry) {
      toastFolderAdded(outcome.value.entry, {openTreeId, library})
    }
  }

  return (
    <Group
      legend="Skills"
      reachNote="Editing an entry reaches every Tree that uses it. ‘On in new Trees’ affects only Trees created later."
    >
      <div className="flex flex-col gap-3">
        {library.folders.map(entry => (
          <FolderEntry key={entry.id} entry={entry} library={library} />
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => void add(null)}>
          Add folder…
        </Button>
        <Button variant="outline" size="sm" onClick={() => void add('claude')}>
          Add ~/.claude/skills
        </Button>
        <Button variant="outline" size="sm" onClick={() => void add('agents')}>
          Add ~/.agents/skills
        </Button>
      </div>
      <Refusal error={error} />
    </Group>
  )
}

interface EntryProps {
  entry: SkillFolderEntry
  library: SkillLibrary
}

function FolderEntry({entry, library}: EntryProps) {
  const headingId = useId()
  const onInNewTrees = useCommand()
  const deletion = useDialogCommand()

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-lg border p-4"
    >
      <div className="flex flex-col gap-1">
        <h3 id={headingId} className="font-mono text-sm break-all">
          {entry.folder}
        </h3>
        <SkillNames entry={entry} library={library} />
        <LeftOutNotes entry={entry} />
      </div>
      <Toggle
        label="On in new Trees"
        description="Each Tree you make from now on starts with its Skills on."
        checked={entry.onInNewTrees}
        onChange={on =>
          void onInNewTrees.run({
            type: 'skill-folder.set-on-in-new-trees',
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
        title="Delete Skill folder?"
        description={`“${entry.folder}” leaves the library, and every Tree that uses its Skills turns them off from its next Reply. The folder stays on your computer.`}
        open={deletion.open}
        running={deletion.running}
        error={deletion.error}
        onCancel={deletion.cancel}
        onConfirm={() =>
          deletion.confirm(async () =>
            bridge().send({type: 'skill-folder.delete', id: entry.id})
          )
        }
      />
    </section>
  )
}

function SkillNames({entry, library}: EntryProps) {
  if (entry.missing) {
    return (
      <p className="text-sm text-destructive">
        This folder isn’t there anymore, so its Skills are off until it’s back.
      </p>
    )
  }

  return (
    <p className="text-sm text-muted-foreground">
      {entry.skills.length === 0
        ? 'No Skills in this folder yet.'
        : markedNames(library, entry)}
    </p>
  )
}
