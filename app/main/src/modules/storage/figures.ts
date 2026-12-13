import type {Attachments} from '#modules/attachments/main'
import type {Database} from '#modules/database/main'
import type {TreeFiles, TurnIds} from '#modules/tree-files/main'
import type {Census, TreeTurns} from './census'
import type {
  StorageBreakdown,
  StorageOverview,
  StorageTarget,
  TreeStorage,
} from '@uz/contract/storage'

import {schema} from '#modules/database/main'
import {treeFoldersOf, workingCopiesOf} from '#modules/tree-files/main'
import {eq} from 'drizzle-orm'
import fs from 'node:fs'

import {
  belowPrompt,
  draftAttachmentIdsOf,
  ownedAttachments,
  sessionBytesOf,
  takeCensus,
  treeTurns,
  turnBytesOf,
  wholeTree,
} from './census'
import {errorOf} from './cleanup'
import {diskUsage, diskUsageOf} from './disk-usage'

const {trees} = schema

export interface FiguresDeps {
  db: Database
  userData: string
  treeFiles: Pick<TreeFiles, 'historyBytesOf' | 'ownLargeFilesOf'>
  attachments: Pick<Attachments, 'extractionsOf'>
  onFailure: (error: Error) => void
}

export function totalOf(breakdown: StorageBreakdown) {
  return Object.values(breakdown).reduce((sum, bytes) => sum + bytes, 0)
}

/** Each figure counts only what deleting its target frees. */
export function createFigures({
  db,
  userData,
  treeFiles,
  attachments,
  onFailure,
}: FiguresDeps) {
  function treeExists(treeId: string) {
    const row = db
      .select({id: trees.id})
      .from(trees)
      .where(eq(trees.id, treeId))
      .get()

    return row !== undefined
  }

  async function turnsBreakdown(
    census: Census,
    turns: TreeTurns,
    owner: TurnIds,
    attachmentOwner = owner
  ) {
    const owned = ownedAttachments(census, attachmentOwner)

    return {
      turns: turnBytesOf(turns, owner),
      providerSessions: sessionBytesOf(census, owner),
      attachments: owned.bytes,
      extractions: await diskUsageOf(
        owned.sha256s.map(sha256 => attachments.extractionsOf(sha256))
      ),
    }
  }

  /** What one Tree's attachment shares only with the others counts too. */
  async function treesBreakdown(
    census: Census,
    treeIds: string[]
  ): Promise<StorageBreakdown> {
    const turns = treeTurns(db, treeIds)
    const folders = treeIds.map(treeId => treeFoldersOf(userData, treeId))

    return {
      ...(await turnsBreakdown(census, turns, wholeTree(turns))),
      fileHistory: await diskUsageOf(folders.map(({store}) => store)),
      largeFiles: await diskUsageOf(folders.map(({largeFiles}) => largeFiles)),
      workingCopies: await diskUsageOf(
        folders.flatMap(({first, others}) => [first, others])
      ),
    }
  }

  async function orNothing(measure: () => Promise<number>) {
    try {
      return await measure()
    } catch (error) {
      onFailure(errorOf(error))

      return 0
    }
  }

  /** A failed Prompt's attachments stay for its draft. */
  async function promptBreakdown(
    census: Census,
    treeId: string,
    promptId: string
  ): Promise<StorageBreakdown | null> {
    const turns = treeTurns(db, [treeId])
    const prompt = turns.prompts.find(({id}) => id === promptId)

    if (!prompt) return null

    const below = belowPrompt(turns, promptId)

    const attachmentOwner =
      draftAttachmentIdsOf(db, promptId).length > 0
        ? {
            ...below,
            promptIds: new Set(
              [...below.promptIds].filter(id => id !== promptId)
            ),
          }
        : below

    return {
      ...(await turnsBreakdown(census, turns, below, attachmentOwner)),
      fileHistory: await orNothing(async () =>
        treeFiles.historyBytesOf(treeId, below)
      ),
      largeFiles: await orNothing(async () =>
        diskUsageOf(await treeFiles.ownLargeFilesOf(treeId, below))
      ),
      workingCopies: await diskUsageOf(
        workingCopiesOf(db, userData, treeId, below)
      ),
    }
  }

  return {
    /** Null when the target is gone. */
    async breakdown(target: StorageTarget): Promise<StorageBreakdown | null> {
      const census = takeCensus(db)

      if (target.kind === 'prompt') {
        return promptBreakdown(census, target.treeId, target.promptId)
      }

      const present = [...new Set(target.treeIds)].filter(treeExists)

      return present.length > 0 ? treesBreakdown(census, present) : null
    },

    async overview(): Promise<Omit<StorageOverview, 'fileManager'>> {
      const census = takeCensus(db)

      const rows = db
        .select({treeId: trees.id, title: trees.title})
        .from(trees)
        .all()

      const measured: TreeStorage[] = []

      for (const row of rows) {
        const breakdown = await treesBreakdown(census, [row.treeId])
        measured.push({...row, bytes: totalOf(breakdown), breakdown})
      }

      const {bavail, bsize} = await fs.promises.statfs(userData)

      return {
        total: await diskUsage(userData),
        free: bavail * bsize,
        trees: measured.toSorted((one, other) => other.bytes - one.bytes),
      }
    },
  }
}
