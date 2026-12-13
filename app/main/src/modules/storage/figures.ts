import type {Attachments} from '#modules/attachments/main'
import type {Database} from '#modules/database/main'
import type {Branch, TreeFiles} from '#modules/tree-files/main'
import type {Census, TreeTurns} from './census'
import type {
  StorageBreakdown,
  StorageOverview,
  StorageTarget,
  TreeStorage,
} from '@uz/contract/storage'

import {schema} from '#modules/database/main'
import {branchWorkingCopies, treeFoldersOf} from '#modules/tree-files/main'
import {STORAGE_CATEGORIES} from '@uz/contract/storage'
import {eq} from 'drizzle-orm'
import fs from 'node:fs'

import {
  branchOf,
  messagesOf,
  ownedAttachments,
  sessionBytesOf,
  takeCensus,
  treeTurns,
  wholeTree,
} from './census'
import {diskUsage, diskUsageOf} from './disk-usage'

const {trees} = schema

export interface FiguresDeps {
  db: Database
  userData: string
  treeFiles: Pick<TreeFiles, 'branchHistoryBytes'>
  attachments: Pick<Attachments, 'extractionsOf'>
  onFailure: (error: Error) => void
}

export function totalOf(breakdown: StorageBreakdown) {
  return Object.values(breakdown).reduce((sum, bytes) => sum + bytes, 0)
}

function added(one: StorageBreakdown, other: StorageBreakdown) {
  const sum = {...one}

  for (const category of STORAGE_CATEGORIES) sum[category] += other[category]

  return sum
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
    owner: Branch
  ) {
    const owned = ownedAttachments(census, owner)

    return {
      messages: messagesOf(turns, owner),
      providerSessions: sessionBytesOf(census, owner),
      attachments: owned.bytes,
      extractions: await diskUsageOf(
        owned.sha256s.map(sha256 => attachments.extractionsOf(sha256))
      ),
    }
  }

  async function treeBreakdown(
    census: Census,
    treeId: string
  ): Promise<StorageBreakdown> {
    const turns = treeTurns(db, treeId)
    const {first, others, store, largeFiles} = treeFoldersOf(userData, treeId)

    return {
      ...(await turnsBreakdown(census, turns, wholeTree(turns))),
      fileHistory: await diskUsage(store),
      largeFiles: await diskUsage(largeFiles),
      workingCopies: await diskUsageOf([first, others]),
    }
  }

  async function historyBytes(treeId: string, branch: Branch) {
    try {
      return await treeFiles.branchHistoryBytes(treeId, branch)
    } catch (error) {
      if (error instanceof Error) onFailure(error)

      return 0
    }
  }

  /**
   * A root Prompt's Branch is the Tree. Nothing cleans a Branch's large files,
   * so deleting one frees none.
   */
  async function branchBreakdown(
    census: Census,
    treeId: string,
    promptId: string
  ): Promise<StorageBreakdown | null> {
    const turns = treeTurns(db, treeId)
    const prompt = turns.prompts.find(({id}) => id === promptId)

    if (!prompt) return null

    if (prompt.parentReplyId === null) return treeBreakdown(census, treeId)

    const branch = branchOf(turns, promptId)

    return {
      ...(await turnsBreakdown(census, turns, branch)),
      fileHistory: await historyBytes(treeId, branch),
      largeFiles: 0,
      workingCopies: await diskUsageOf(
        branchWorkingCopies(db, userData, treeId, branch)
      ),
    }
  }

  return {
    /** Null when the target is gone. */
    async breakdown(target: StorageTarget): Promise<StorageBreakdown | null> {
      const census = takeCensus(db)

      if (target.kind === 'branch') {
        return branchBreakdown(census, target.treeId, target.promptId)
      }

      const present = [...new Set(target.treeIds)].filter(treeExists)
      let sum: StorageBreakdown | null = null

      for (const treeId of present) {
        const measured = await treeBreakdown(census, treeId)
        sum = sum ? added(sum, measured) : measured
      }

      return sum
    },

    async overview(): Promise<Omit<StorageOverview, 'fileManager'>> {
      const census = takeCensus(db)

      const rows = db
        .select({treeId: trees.id, title: trees.title})
        .from(trees)
        .all()

      const measured: TreeStorage[] = []

      for (const row of rows) {
        const breakdown = await treeBreakdown(census, row.treeId)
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
