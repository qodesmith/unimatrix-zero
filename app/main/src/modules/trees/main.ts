import type {Database} from '#modules/database/main'
import type {AppEvent} from '@uz/contract/events'
import type {TreeTools} from '@uz/contract/tools'
import type {Tree} from '@uz/contract/trees'
import type {ReplyStatus} from '@uz/contract/turns'

import {schema} from '#modules/database/main'
import {saveSystemPrompt} from '#modules/system-prompts/main'
import {TREE_TITLE_MAX_LENGTH} from '@uz/contract/trees'
import {and, desc, eq, getColumns, isNull, sql} from 'drizzle-orm'

const {trees, prompts, systemPrompts, workingCopies} = schema

const rootText = sql<string | null>`(
  select ${prompts.text} from ${prompts}
  where ${prompts.treeId} = ${trees.id} and ${prompts.parentReplyId} is null
  order by ${prompts.createdAt}, ${prompts.id}
  limit 1
)`

const lastActiveAt = sql`coalesce(
  (select max(${prompts.createdAt}) from ${prompts}
    where ${prompts.treeId} = ${trees.id}),
  ${trees.createdAt}
)`

const folderReplyId = sql<string | null>`(
  select ${workingCopies.headReplyId} from ${workingCopies}
  where ${workingCopies.treeId} = ${trees.id} and ${workingCopies.linked}
)`

const rowFields = {
  ...getColumns(trees),
  rootText,
  folderReplyId,
  systemPromptText: systemPrompts.text,
  lastActiveAt: lastActiveAt.mapWith(trees.createdAt),
}

function firstLineOf(text: string | null) {
  const line = text?.split('\n', 1)[0]?.trim()

  return line ? line.slice(0, TREE_TITLE_MAX_LENGTH) : null
}

type TreeRow = NonNullable<ReturnType<ReturnType<typeof selectRows>['get']>>

function selectRows(db: Database) {
  return db
    .select(rowFields)
    .from(trees)
    .innerJoin(systemPrompts, eq(systemPrompts.id, trees.systemPromptId))
}

function toTree(row: TreeRow): Tree {
  return {
    id: row.id,
    title: row.title,
    firstLine: firstLineOf(row.rootText),
    createdAt: row.createdAt.toISOString(),
    lastActiveAt: row.lastActiveAt.toISOString(),
    unseenFailure: row.unseenFailure,
    systemPrompt: {id: row.systemPromptId, text: row.systemPromptText},
    tools: {
      webSearch: row.webSearch,
      claudeConnectors: row.claudeConnectors,
      claudeBuiltInSkills: row.claudeBuiltInSkills,
      chatgptBuiltInSkills: row.chatgptBuiltInSkills,
      chatgptRemotePlugins: row.chatgptRemotePlugins,
    },
    setupCommand: row.setupCommand,
    linkedFolder:
      row.linkedFolder === null
        ? null
        : {
            path: row.linkedFolder,
            replyId: row.folderReplyId,
            sync: row.syncFolder,
            syncFailure: row.folderSyncFailure,
          },
  }
}

export type Trees = ReturnType<typeof createTrees>

export function createTrees(db: Database) {
  function get(id: string): Tree | null {
    const row = selectRows(db).where(eq(trees.id, id)).get()

    return row ? toTree(row) : null
  }

  function updated(row: {id: string} | undefined) {
    return row ? get(row.id) : null
  }

  return {
    create(now: Date, systemPrompt: string, tools: TreeTools): Tree {
      const {id} = db
        .insert(trees)
        .values({
          systemPromptId: saveSystemPrompt(db, systemPrompt),
          ...tools,
          createdAt: now,
        })
        .returning({id: trees.id})
        .get()

      const tree = get(id)

      if (!tree) throw new Error('That Tree was not saved.')

      return tree
    },

    list(): Tree[] {
      return selectRows(db)
        .orderBy(desc(lastActiveAt), desc(trees.id))
        .all()
        .map(toTree)
    },

    get,

    rename(id: string, title: string): Tree | null {
      return updated(
        db
          .update(trees)
          .set({title})
          .where(eq(trees.id, id))
          .returning({id: trees.id})
          .get()
      )
    },

    nameAutomatically(id: string, title: string): Tree | null {
      return updated(
        db
          .update(trees)
          .set({title})
          .where(and(eq(trees.id, id), isNull(trees.title)))
          .returning({id: trees.id})
          .get()
      )
    },

    setSystemPrompt(id: string, text: string): Tree | null {
      if (!get(id)) return null

      return updated(
        db
          .update(trees)
          .set({systemPromptId: saveSystemPrompt(db, text)})
          .where(eq(trees.id, id))
          .returning({id: trees.id})
          .get()
      )
    },

    setSetupCommand(id: string, command: string): Tree | null {
      return updated(
        db
          .update(trees)
          .set({setupCommand: command === '' ? null : command})
          .where(eq(trees.id, id))
          .returning({id: trees.id})
          .get()
      )
    },

    setTools(id: string, changes: Partial<TreeTools>): Tree | null {
      if (Object.keys(changes).length === 0) return get(id)

      return updated(
        db
          .update(trees)
          .set(changes)
          .where(eq(trees.id, id))
          .returning({id: trees.id})
          .get()
      )
    },

    markSeen(id: string): {tree: Tree; changed: boolean} | null {
      const changed = db
        .update(trees)
        .set({unseenFailure: false})
        .where(and(eq(trees.id, id), eq(trees.unseenFailure, true)))
        .returning({id: trees.id})
        .get()

      const tree = get(id)

      return tree && {tree, changed: changed !== undefined}
    },

    markFailed(id: string): Tree | null {
      return updated(
        db
          .update(trees)
          .set({unseenFailure: true})
          .where(eq(trees.id, id))
          .returning({id: trees.id})
          .get()
      )
    },

    delete(id: string): void {
      db.delete(trees).where(eq(trees.id, id)).run()
    },
  }
}

export function createTreeRows(
  store: Trees,
  publish: (event: AppEvent) => void
) {
  function changed(tree: Tree | null) {
    if (tree) publish({type: 'TREE_CHANGED', tree})
  }

  return {
    turnsChanged: (treeId: string) => changed(store.get(treeId)),

    replyFinished({treeId, status}: {treeId: string; status: ReplyStatus}) {
      if (status === 'failed') changed(store.markFailed(treeId))
    },
  }
}
