import type {Answers} from '#modules/test-main/main'
import type {Tree} from '@uz/contract/trees'

import {treeName} from '@uz/contract/trees'

const GONE = {ok: false, error: {code: 'not-found', message: 'Gone'}} as const

export function fakeExports(trees: readonly Tree[]): Answers {
  return {
    'export.save': ({treeId}) =>
      trees.some(tree => tree.id === treeId)
        ? {ok: true, value: {saved: true}}
        : GONE,
    'export.preview': ({treeId, format, includeSystemPrompt}) => {
      const found = trees.find(tree => tree.id === treeId)

      if (!found) return GONE

      const title = treeName(found)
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
    },
  }
}
