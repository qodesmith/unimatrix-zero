import type {WhatsNew} from '@uz/contract/updates'

import {compareVersions} from '@uz/app-bundle'
import {VersionSchema} from '@uz/contract/diagnostics'
import fs from 'node:fs'
import {z} from 'zod'

const RecordSchema = z.object({version: VersionSchema})

interface WhatsNewDeps {
  file: string
  version: string
  reports: {
    fixed: () => number[]
    forget: (issues: number[]) => void
  }
}

function lastVersion(file: string) {
  try {
    return RecordSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8'))).version
  } catch {
    return null
  }
}

export function createWhatsNew({file, version, reports}: WhatsNewDeps) {
  const last = lastVersion(file)
  let recorded = last === version

  let news: WhatsNew | null =
    last !== null && compareVersions(version, last) > 0
      ? {version, fixedReports: reports.fixed()}
      : null

  return {
    current: () => news,

    /** Called once a window has it, so an update that never opens tells nothing. */
    shown() {
      if (recorded) return

      recorded = true

      try {
        fs.writeFileSync(file, `${JSON.stringify({version})}\n`)

        if (news) reports.forget(news.fixedReports)
      } catch (error) {
        process.stderr.write(`What’s new: ${String(error)}\n`)
      }
    },

    close() {
      news = null
    },
  }
}

export type WhatsNewStore = ReturnType<typeof createWhatsNew>
