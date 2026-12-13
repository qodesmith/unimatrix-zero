import type {Database} from '#modules/database/main'

import {schema} from '#modules/database/main'
import {and, eq, lt, notExists, sql} from 'drizzle-orm'
import fs from 'node:fs'
import path from 'node:path'

import {treeLinksOf} from './host'
import {extractionsPath, shrunkPath} from './originals'

const {attachments, promptAttachments, prompts, trees} = schema

const SHA256 = /^[\da-f]{64}$/u

const TREE_ID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/u

function namesIn(folder: string) {
  return fs.existsSync(folder) ? fs.readdirSync(folder) : []
}

function remove(target: string) {
  fs.rmSync(target, {recursive: true, force: true})
}

export function extractionsOf(dir: string, sha256: string) {
  return path.join(extractionsPath(dir), sha256)
}

function inUse(db: Database) {
  const rows = db
    .select({
      sha256: attachments.sha256,
      shrunkSha256: attachments.shrunkSha256,
    })
    .from(attachments)
    .all()

  return {
    originals: new Set(rows.map(row => row.sha256)),
    shrunk: new Set(rows.map(row => row.shrunkSha256)),
  }
}

export type Unlinked = {ids: string[]} | {before: Date}

function chosen(which: Unlinked) {
  return 'ids' in which
    ? sql`${attachments.id} IN (SELECT value FROM json_each(${JSON.stringify(which.ids)}))`
    : lt(attachments.createdAt, which.before)
}

/**
 * Deletes the chosen rows no Prompt carries, then every file no row uses. A
 * file `adding` names is still being saved for a row to come.
 */
export function removeUnlinked(
  db: Database,
  dir: string,
  adding: ReadonlySet<string>,
  which: Unlinked
) {
  const unlinked = notExists(
    db
      .select({id: promptAttachments.id})
      .from(promptAttachments)
      .where(eq(promptAttachments.attachmentId, attachments.id))
  )

  const removed = db
    .delete(attachments)
    .where(and(chosen(which), unlinked))
    .returning({
      sha256: attachments.sha256,
      shrunkSha256: attachments.shrunkSha256,
      shrunkMediaType: attachments.shrunkMediaType,
    })
    .all()

  const used = inUse(db)

  for (const {sha256, shrunkSha256, shrunkMediaType} of removed) {
    if (sha256 !== null && !used.originals.has(sha256) && !adding.has(sha256)) {
      remove(path.join(dir, sha256))
      remove(extractionsOf(dir, sha256))
    }

    if (
      shrunkSha256 !== null &&
      shrunkMediaType !== null &&
      !used.shrunk.has(shrunkSha256) &&
      !adding.has(shrunkSha256)
    ) {
      remove(shrunkPath(dir, shrunkSha256, shrunkMediaType))
    }
  }
}

/**
 * Synchronous, so no Prompt sent meanwhile has a link made and then removed:
 * a link keeps its file's space taken.
 */
export function pruneTreeLinks(db: Database, links: string, treeId: string) {
  const folder = treeLinksOf(links, treeId)

  const rows = db
    .select({
      sha256: attachments.sha256,
      shrunkSha256: attachments.shrunkSha256,
    })
    .from(promptAttachments)
    .innerJoin(attachments, eq(attachments.id, promptAttachments.attachmentId))
    .innerJoin(prompts, eq(prompts.id, promptAttachments.promptId))
    .where(eq(prompts.treeId, treeId))
    .all()

  const originals = new Set(rows.map(row => row.sha256))
  const shrunk = new Set(rows.map(row => row.shrunkSha256))

  for (const name of namesIn(folder)) {
    if (SHA256.test(name) && !originals.has(name)) {
      remove(path.join(folder, name))
    }
  }

  const shrunkFolder = path.join(folder, 'shrunk')

  for (const name of namesIn(shrunkFolder)) {
    if (!shrunk.has(name.split('.')[0] ?? '')) {
      remove(path.join(shrunkFolder, name))
    }
  }

  const extractions = extractionsPath(folder)

  for (const name of namesIn(extractions)) {
    if (!originals.has(name)) remove(path.join(extractions, name))
  }
}

export function removeTreeLinks(links: string, treeId: string) {
  remove(treeLinksOf(links, treeId))
}

/** Read before the rows: a new Tree's row comes before its folder. */
export function removeLinksWithoutTree(db: Database, links: string) {
  const names = namesIn(links)

  const live = new Set(
    db
      .select({id: trees.id})
      .from(trees)
      .all()
      .map(({id}) => id)
  )

  for (const name of names) {
    if (TREE_ID.test(name) && !live.has(name)) remove(path.join(links, name))
  }
}
