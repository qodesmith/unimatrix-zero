import type {Command} from '@uz/contract/commands'
import type {PluginEntry, SkillFolderEntry} from '@uz/contract/skills'

import {bridge} from '#modules/bridge/main'
import {toast} from 'sonner'

async function turnOn(commands: Command[]) {
  for (const command of commands) {
    const outcome = await bridge().send(command)

    if (!outcome.ok) {
      toast(outcome.error.message)

      return
    }
  }
}

interface Added {
  title: string
  description: string
  commandsFor: (treeId: string) => Command[]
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

export function toastFolderAdded(
  entry: SkillFolderEntry,
  openTreeId: string | null
) {
  toastAdded({
    title: `Added “${entry.folder}”`,
    description:
      entry.skills.length === 0
        ? 'It has no Skills yet. Any you put in it are on in new Trees.'
        : 'Its Skills are on in new Trees, and off in the Trees you already made.',
    commandsFor: treeId =>
      entry.skills.map(({name}) => ({
        type: 'tree.set-skill',
        treeId,
        name,
        on: true,
      })),
    openTreeId,
  })
}

export function toastPluginAdded(
  entry: PluginEntry,
  openTreeId: string | null
) {
  toastAdded({
    title: `Added “${entry.name}”`,
    description: 'It’s on in new Trees, and off in the Trees you already made.',
    commandsFor: treeId => [
      {type: 'tree.set-plugin', treeId, pluginId: entry.id, on: true},
    ],
    openTreeId,
  })
}
