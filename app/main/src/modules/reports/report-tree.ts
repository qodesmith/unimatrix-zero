import type {Database} from '#modules/database/main'
import type {ReportTree} from '@uz/contract/reports'
import type {Settings} from '@uz/contract/settings'
import type {Tree} from '@uz/contract/trees'

import {schema} from '#modules/database/main'
import {BuiltInThemeIdSchema} from '@uz/contract/theme'
import {eq} from 'drizzle-orm'

const {prompts, replies} = schema

interface ReportTreeDeps {
  db: Database
  tree: (id: string) => Tree | null
  settings: () => Settings
}

/** A Fork is a Reply two or more Prompts answer. */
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
  const walk = (answering.get(null) ?? []).map(({id}) => ({id, turns: 1}))

  for (let next = walk.pop(); next; next = walk.pop()) {
    const replyId = replyTo.get(next.id)
    const turns = replyId === undefined ? next.turns : next.turns + 1

    depth = Math.max(depth, turns)

    for (const {id} of replyId === undefined
      ? []
      : (answering.get(replyId) ?? [])) {
      walk.push({id, turns: turns + 1})
    }
  }

  const forks = [...answering].filter(
    ([replyId, rows]) => replyId !== null && rows.length >= 2
  ).length

  return {depth, turns: promptRows.length + replyRows.length, forks}
}

/**
 * The shape of the Tree a Report carries (ADR 0017), read from the database
 * and Settings. Null for a Tree that no longer exists.
 */
export function readReportTree({db, tree, settings}: ReportTreeDeps) {
  return (treeId: string, chatOpen: boolean): ReportTree | null => {
    const found = tree(treeId)

    if (found === null) return null

    const {canvasOrientation, themeId, themeMode, permissionMode} = settings()
    const builtIn = BuiltInThemeIdSchema.safeParse(themeId)

    return {
      ...turnCounts(db, treeId),
      canvasOrientation,
      chatOpen,
      linkedFolder: found.linkedFolder !== null,
      permissionMode: found.permissionMode ?? permissionMode,
      skillsOn:
        found.folderSkills.length +
        found.pluginSkills.length +
        found.ownSkills.filter(({on}) => on).length,
      mcpServersOn: found.mcpServerIds.length,
      pluginsOn: found.wholePluginIds.length,
      theme: builtIn.success ? builtIn.data : 'custom',
      themeMode,
    }
  }
}
