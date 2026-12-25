import type {Database} from '#modules/database/main'
import type {Extractor} from './extractions'
import type {ShrunkMediaType} from './originals'

import {schema} from '#modules/database/main'
import {onceUnlocked} from '#modules/tree-files/main'
import {and, eq, inArray, isNotNull, isNull} from 'drizzle-orm'
import {randomUUID} from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

import {extractionFor} from './extractions'
import {exists, originalPath, shrunkPath} from './originals'

const {attachments, promptAttachments, prompts} = schema

type WriteRestored = (target: string) => Promise<void>

interface RestoringDeps {
  db: Database
  dir: string
  extract: Extractor
}

async function writeNew(dir: string, target: string, write: WriteRestored) {
  if (await exists(target)) return

  await fs.mkdir(path.dirname(target), {recursive: true, mode: 0o700})
  const temporary = path.join(dir, `.${randomUUID()}.tmp`)

  try {
    await write(temporary)
    await onceUnlocked(async () => fs.rename(temporary, target))
  } finally {
    await fs.rm(temporary, {force: true})
  }
}

async function nameAgain(kept: string, target: string) {
  if (await exists(target)) return

  try {
    await fs.link(kept, target)
  } catch {
    await fs.copyFile(kept, target)
  }
}

export function createRestoring({db, dir, extract}: RestoringDeps) {
  async function restoreOriginal(
    sha256: string,
    names: string[],
    write: WriteRestored
  ) {
    const [first, ...others] = names

    if (first === undefined) return

    const kept = originalPath(dir, sha256, first)
    await writeNew(dir, kept, write)

    for (const name of others) {
      await nameAgain(kept, originalPath(dir, sha256, name))
    }
  }

  async function restoreShrunk(
    shrunk: {sha256: string; mediaType: ShrunkMediaType},
    write: WriteRestored
  ) {
    await writeNew(dir, shrunkPath(dir, shrunk.sha256, shrunk.mediaType), write)
  }

  async function rebuildExtractions(treeIds: string[]) {
    if (treeIds.length === 0) return

    const rows = db
      .selectDistinct({
        id: attachments.id,
        sha256: attachments.sha256,
        name: attachments.name,
      })
      .from(attachments)
      .innerJoin(
        promptAttachments,
        eq(promptAttachments.attachmentId, attachments.id)
      )
      .innerJoin(prompts, eq(prompts.id, promptAttachments.promptId))
      .where(
        and(
          inArray(prompts.treeId, treeIds),
          isNull(attachments.extraction),
          isNotNull(attachments.sha256)
        )
      )
      .all()

    for (const row of rows) {
      if (row.sha256 === null) continue

      const bytes = await fs
        .readFile(originalPath(dir, row.sha256, row.name))
        .catch(() => null)

      if (bytes === null) continue

      const extraction = await extractionFor(
        {db, dir, extract},
        {sha256: row.sha256, bytes}
      )

      if (extraction !== null) {
        db.update(attachments)
          .set({extraction})
          .where(eq(attachments.id, row.id))
          .run()
      }
    }
  }

  const restored = {
    hasOriginal: async (sha256: string, name: string) =>
      exists(originalPath(dir, sha256, name)),
    hasShrunk: async (sha256: string, mediaType: ShrunkMediaType) =>
      exists(shrunkPath(dir, sha256, mediaType)),
  }

  return {...restored, restoreOriginal, restoreShrunk, rebuildExtractions}
}
