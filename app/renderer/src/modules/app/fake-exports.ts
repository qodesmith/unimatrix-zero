import type {Command, CommandOutcome, CommandType} from '@uz/contract/commands'
import type {Tree} from '@uz/contract/trees'

export type ExportCommand = Extract<
  Command,
  {type: 'export.preview' | 'export.save'}
>

export function isExportCommand(command: Command): command is ExportCommand {
  return command.type === 'export.preview' || command.type === 'export.save'
}

/** A preview names the Tree and the choice it was built for. */
export function fakeExports(trees: readonly Tree[]) {
  return function answer(command: ExportCommand): CommandOutcome<CommandType> {
    const found = trees.find(tree => tree.id === command.treeId)

    if (!found) return {ok: false, error: {code: 'not-found', message: 'Gone'}}

    if (command.type === 'export.save') return {ok: true, value: {saved: true}}

    const {format, includeSystemPrompt} = command
    const title = found.title ?? 'Untitled Tree'
    const markdown = `# ${title} as ${format.kind}${includeSystemPrompt ? ', with its System prompt' : ''}\n`

    return {
      ok: true,
      value:
        format.kind === 'per-thread'
          ? {
              folder: title,
              files: [
                {name: '01 - First.md', markdown},
                {name: '02 - Second.md', markdown},
              ],
            }
          : {folder: null, files: [{name: 'Export.md', markdown}]},
    }
  }
}
