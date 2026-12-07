import type {SkillSwitch} from './tree-switch'
import type {
  PluginEntry,
  SkillFolderEntry,
  SkillLibrary,
} from '@uz/contract/skills'

import {toast} from 'sonner'

import {switchSkills} from './tree-switch'
import {alsoInSentences} from './words'

async function turnOn(commands: SkillSwitch[]) {
  for (const command of commands) {
    const outcome = await switchSkills(command)

    if (!outcome.ok) {
      toast(outcome.error.message)

      return
    }
  }
}

interface Added {
  title: string
  description: string
  commandsFor: (treeId: string) => SkillSwitch[]
  openTreeId: string | null
}

function toastAdded({title, description, commandsFor, openTreeId}: Added) {
  const offered = openTreeId === null ? [] : commandsFor(openTreeId)

  toast(title, {
    description,
    action:
      offered.length === 0
        ? undefined
        : {label: 'Turn on in this Tree', onClick: () => void turnOn(offered)},
  })
}

interface Where {
  openTreeId: string | null
  library: SkillLibrary
}

function withClashes(
  description: string,
  library: SkillLibrary,
  entry: SkillFolderEntry | PluginEntry
) {
  return [description, ...alsoInSentences(library, entry)].join(' ')
}

export function toastFolderAdded(
  entry: SkillFolderEntry,
  {openTreeId, library}: Where
) {
  toastAdded({
    title: `Added “${entry.folder}”`,
    description:
      entry.skills.length === 0
        ? 'It has no Skills yet. Any you put in it are on in new Trees.'
        : withClashes(
            'Its Skills are on in new Trees, and off in the Trees you already made.',
            library,
            entry
          ),
    commandsFor: treeId =>
      entry.skills.map(({name}) => ({
        type: 'tree.set-skill',
        treeId,
        folderId: entry.id,
        name,
        on: true,
      })),
    openTreeId,
  })
}

export function toastPluginAdded(
  entry: PluginEntry,
  {openTreeId, library}: Where
) {
  toastAdded({
    title: `Added “${entry.name}”`,
    description: withClashes(
      'It’s on in new Trees, and off in the Trees you already made.',
      library,
      entry
    ),
    commandsFor: treeId => [
      {type: 'tree.set-plugin', treeId, pluginId: entry.id, on: true},
    ],
    openTreeId,
  })
}
