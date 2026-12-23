import type {Fetch} from '#modules/github/main'

import {ManifestSchema} from '@uz/contract/manifest'
import {z} from 'zod'

const FIXED_FIELDS = ManifestSchema.shape.fixed.unwrap().element.shape

const FixedListSchema = z.looseObject({
  fixed: z
    .array(
      z.looseObject({
        issue: FIXED_FIELDS.issue,
        version: FIXED_FIELDS.version,
      })
    )
    .optional(),
})

export async function fixedIn(
  fetch: Fetch,
  manifestUrl: string,
  issue: number
): Promise<string | null> {
  try {
    const response = await fetch(manifestUrl)
    const parsed = FixedListSchema.safeParse(await response.json())

    if (!parsed.success) return null

    return (
      parsed.data.fixed?.find(entry => entry.issue === issue)?.version ?? null
    )
  } catch {
    return null
  }
}

function numbersOf(version: string): number[] {
  return (/^(\d+)\.(\d+)\.(\d+)/.exec(version) ?? []).slice(1).map(Number)
}

export function isOlder(version: string, than: string): boolean {
  const a = numbersOf(version)
  const b = numbersOf(than)
  const at = a.findIndex((part, index) => part !== b[index])

  return at !== -1 && (a[at] ?? 0) < (b[at] ?? 0)
}
