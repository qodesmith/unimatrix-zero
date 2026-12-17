import type {Fetch} from '#modules/github/main'

import {ManifestSchema} from '@uz/contract/manifest'
import {z} from 'zod'

const FIXED_FIELDS = ManifestSchema.shape.fixed.unwrap().element.shape

/** Only each entry's issue and version are read, so nothing else is strict. */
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

/**
 * The first app version that fixed `issue`, from the manifest's `fixed`
 * list, or null when it isn't listed or the manifest can't be read.
 */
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

/** Compares `x.y.z` as numbers, so 1.10.0 is newer than 1.9.0. */
export function isOlder(version: string, than: string): boolean {
  const a = numbersOf(version)
  const b = numbersOf(than)
  const at = a.findIndex((part, index) => part !== b[index])

  return at !== -1 && (a[at] ?? 0) < (b[at] ?? 0)
}
