import type {Database} from '#modules/database/main'
import type {ReportSettings, ReportTree} from '@uz/contract/reports'
import type {Settings} from '@uz/contract/settings'
import type {Tree} from '@uz/contract/trees'

import {schema} from '#modules/database/main'
import {BuiltInThemeIdSchema} from '@uz/contract/theme'
import {eq} from 'drizzle-orm'

const {prompts, replies} = schema

interface ReportReaderDeps {
  db: Database
  tree: (id: string) => Tree | null
  settings: () => Settings
}

function turnCounts(db: Database, treeId: string) {
  const promptRows = db
    .select({id: prompts.id, parentReplyId: prompts.parentReplyId})
    .from(prompts)
    .where(eq(prompts.treeId, treeId))
    .all()

  const replyRows = db
    .select({id: replies.id, promptId: replies.promptId})
    .from(replies)
    .where(eq(replies.treeId, treeId))
    .all()

  const replyTo = new Map(replyRows.map(row => [row.promptId, row.id]))
  const answering = Map.groupBy(promptRows, row => row.parentReplyId)

  let depth = 0
  const toVisit = (answering.get(null) ?? []).map(({id}) => ({id, turns: 1}))

  for (let next = toVisit.pop(); next; next = toVisit.pop()) {
    const replyId = replyTo.get(next.id)
    const turns = replyId === undefined ? next.turns : next.turns + 1

    depth = Math.max(depth, turns)

    for (const {id} of replyId === undefined
      ? []
      : (answering.get(replyId) ?? [])) {
      toVisit.push({id, turns: turns + 1})
    }
  }

  const forks = [...answering].filter(
    ([replyId, rows]) => replyId !== null && rows.length >= 2
  ).length

  return {depth, turns: promptRows.length + replyRows.length, forks}
}

export interface ReportReader {
  settings: () => ReportSettings
  /** Null for a Tree that no longer exists. */
  tree: (treeId: string, chatOpen: boolean | null) => ReportTree | null
}

/** Reads a Report's Settings and Tree as they are now. */
export function createReportReader({
  db,
  tree,
  settings,
}: ReportReaderDeps): ReportReader {
  return {
    settings() {
      const {canvasOrientation, themeId, themeMode} = settings()
      const builtIn = BuiltInThemeIdSchema.safeParse(themeId)

      return {
        canvasOrientation,
        theme: builtIn.success ? builtIn.data : 'custom',
        themeMode,
      }
    },

    tree(treeId, chatOpen) {
      const found = tree(treeId)

      if (found === null) return null

      return {
        ...turnCounts(db, treeId),
        chatOpen,
        linkedFolder: found.linkedFolder !== null,
        permissionMode: found.permissionMode ?? settings().permissionMode,
        skillsOn:
          found.folderSkills.length +
          found.pluginSkills.length +
          found.ownSkills.filter(({on}) => on).length,
        mcpServersOn: found.mcpServerIds.length,
        pluginsOn: found.wholePluginIds.length,
      }
    },
  }
}
