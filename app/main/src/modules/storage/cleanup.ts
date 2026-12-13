import type {Attachments, Unlinked} from '#modules/attachments/main'
import type {Database} from '#modules/database/main'
import type {KeptSession} from '#modules/sessions/main'
import type {TreeFiles} from '#modules/tree-files/main'
import type {ReplyHosts} from '#modules/turns/main'
import type {SignInRequest} from '@uz/contract/host'
import type {ProviderId} from '@uz/contract/providers'

import {schema} from '#modules/database/main'
import {deleteUnreferencedSessions} from '#modules/sessions/main'

const SESSIONS_RETRY_MS = 30_000

export interface CleanupDeps {
  db: Database
  treeFiles: Pick<
    TreeFiles,
    'removeTree' | 'dropGoneSnapshots' | 'removeFoldersWithoutTree'
  >
  attachments: Pick<
    Attachments,
    | 'removeUnused'
    | 'pruneTreeLinks'
    | 'removeTreeLinks'
    | 'removeLinksWithoutTree'
  >
  hosts: ReplyHosts
  vendorProgramFor: (provider: ProviderId) => SignInRequest
  streaming: () => boolean
  onFailure: (error: Error) => void
  later?: (run: () => void) => void
}

interface Leftovers {
  removedTrees: string[]
  changedTrees: string[]
  attachments: Unlinked
  /** The sessions the Trees' Replies referenced before the deletion. */
  sessions?: KeptSession[]
  collectLoose?: boolean
}

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- what a `catch` gives
export function errorOf(caught: unknown) {
  return caught instanceof Error ? caught : new Error(String(caught))
}

/** One step at a time, in order; a step that fails is reported and skipped. */
export function createCleanup({
  db,
  treeFiles,
  attachments,
  hosts,
  vendorProgramFor,
  streaming,
  onFailure,
  later = run => setTimeout(run, SESSIONS_RETRY_MS),
}: CleanupDeps) {
  let chain = Promise.resolve()
  let retrying = false
  let formerlyReferenced: KeptSession[] = []

  function step(work: () => Promise<void> | void) {
    chain = chain.then(work).catch(caught => onFailure(errorOf(caught)))
  }

  function deleteSessionsOnHost(provider: ProviderId, sessionIds: string[]) {
    if (!hosts.ready(provider)) return

    try {
      hosts.send(provider, {
        type: 'session.delete',
        sessionIds,
        vendorProgram: vendorProgramFor(provider),
      })
    } catch {
      // Best-effort: the vendor program keeps its own copy.
    }
  }

  function removeSessions() {
    if (streaming()) {
      if (retrying) return

      retrying = true
      later(() => {
        retrying = false
        step(removeSessions)
      })

      return
    }

    const former = formerlyReferenced
    formerlyReferenced = []

    for (const [provider, ids] of deleteUnreferencedSessions(db, former)) {
      deleteSessionsOnHost(provider, [...ids])
    }
  }

  function clean({
    removedTrees,
    changedTrees,
    attachments: unused,
    sessions = [],
    collectLoose = false,
  }: Leftovers) {
    formerlyReferenced = [...formerlyReferenced, ...sessions]

    step(() => {
      attachments.removeUnused(unused)

      for (const treeId of removedTrees) attachments.removeTreeLinks(treeId)

      for (const treeId of changedTrees) attachments.pruneTreeLinks(treeId)
    })

    for (const treeId of removedTrees) {
      step(async () => treeFiles.removeTree(treeId))
    }

    for (const treeId of changedTrees) {
      step(async () => treeFiles.dropGoneSnapshots(treeId, {collectLoose}))
    }

    step(removeSessions)
  }

  return {
    clean,

    /** Everything a deletion leaves, as at launch, when no Input holds a draft. */
    sweep(launchedAt: Date) {
      step(async () => treeFiles.removeFoldersWithoutTree())
      step(() => attachments.removeLinksWithoutTree())

      const treeIds = db
        .select({id: schema.trees.id})
        .from(schema.trees)
        .all()
        .map(({id}) => id)

      clean({
        removedTrees: [],
        changedTrees: treeIds,
        attachments: {before: launchedAt},
        collectLoose: true,
      })
    },

    settled: async () => chain,
  }
}
