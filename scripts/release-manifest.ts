import type {Context} from './release-context.ts'
import type {SignedManifest} from '@uz/contract/manifest'

import {SignedManifestSchema} from '@uz/contract/manifest'

import {
  publicKeyOf,
  verifiedManifest,
} from '../shell/src/modules/signature/main'
import {stop} from './relay-run.ts'

const DAY_MS = 24 * 60 * 60 * 1000
const VALID_DAYS = 30

/** ADR 0007: `fixed` covers only the last few releases. */
const FIXED_RELEASES = 5

export function readManifest(text: string, publicKey: string) {
  const fields = verifiedManifest(text, publicKeyOf(publicKey))
  const parsed = SignedManifestSchema.safeParse(fields)

  return parsed.success ? parsed.data : null
}

/** Null only for a 404: any other trouble stops the release (ADR 0016). */
async function fetchManifest(url: string, publicKey: string) {
  let response: Response

  try {
    response = await fetch(url, {cache: 'no-store'})
  } catch (error) {
    return stop([`Couldn’t fetch the manifest at ${url}: ${String(error)}`])
  }

  if (response.status === 404) return null

  if (!response.ok) {
    return stop([`The manifest at ${url} answered ${response.status}.`])
  }

  const text = await response.text()
  const manifest = readManifest(text, publicKey)

  if (!manifest) {
    return stop([
      `The manifest at ${url} isn’t signed with the release key. Nothing was released: find out who changed it.`,
    ])
  }

  return {manifest, text}
}

export type FetchedManifest = NonNullable<
  Awaited<ReturnType<typeof fetchManifest>>
>

/**
 * The site can serve an older copy for minutes after a release, and a manifest
 * built on it would drop that release.
 */
export async function currentManifest({config, repo, kept}: Context) {
  const {manifestUrl, publicKey} = config
  const fetched = await fetchManifest(manifestUrl, publicKey)
  const pushed = await repo.manifestOnPagesBranch()

  if ((fetched?.text.trim() ?? null) !== pushed) {
    stop([
      `${manifestUrl} doesn’t serve the manifest that was pushed last. After a release, wait a few minutes and try again.`,
    ])
  }

  const last = kept.lastSequence()

  // Whoever holds the GitHub account can put back or delete a signed manifest,
  // but can't change what this machine remembers (ADR 0016).
  if ((fetched?.manifest.sequence ?? 0) < last) {
    stop([
      `${manifestUrl} ${fetched ? 'serves an older manifest' : 'serves no manifest'}, but this machine published number ${last}. Nothing was released: find out who changed it.`,
    ])
  }

  return fetched
}

function partsOf(version: string) {
  return version.split('.').map(Number)
}

export function compareReleases(a: string, b: string) {
  const [left, right] = [partsOf(a), partsOf(b)]
  const at = left.findIndex((part, index) => part !== right[index])

  return at === -1 ? 0 : (left[at] ?? 0) - (right[at] ?? 0)
}

type ListedBundle = SignedManifest['bundles'][number]

function newestFirst(bundles: ListedBundle[]) {
  return bundles.toSorted((a, b) => compareReleases(b.version, a.version))
}

export function newestBundle(bundles: ListedBundle[]) {
  return newestFirst(bundles)[0]
}

/** An older shell still finds the newest bundle it can run (ADR 0007). */
function newestPerShell(bundles: ListedBundle[]) {
  return newestFirst(bundles).filter(
    (bundle, index, sorted) =>
      !sorted.slice(0, index).some(newer => newer.minShell <= bundle.minShell)
  )
}

type Fixed = NonNullable<SignedManifest['fixed']>

function recentFixes(added: Fixed, before: Fixed) {
  const again = new Set(added.map(({issue}) => issue))
  const all = [...added, ...before.filter(({issue}) => !again.has(issue))]

  const kept = new Set(
    [...new Set(all.map(({version}) => version))]
      .toSorted((a, b) => compareReleases(b, a))
      .slice(0, FIXED_RELEASES)
  )

  return all.filter(({version}) => kept.has(version))
}

interface NextManifest {
  current: SignedManifest | null
  bundle: ListedBundle | null
  shell: SignedManifest['shell']
  fixed: Fixed
  reports: SignedManifest['reports']
  now: Date
}

export function nextManifest({
  current,
  bundle,
  shell,
  fixed,
  reports,
  now,
}: NextManifest): SignedManifest {
  return SignedManifestSchema.parse({
    sequence: (current?.sequence ?? 0) + 1,
    expires: new Date(now.getTime() + VALID_DAYS * DAY_MS).toISOString(),
    bundles: newestPerShell([
      ...(bundle ? [bundle] : []),
      ...(current?.bundles ?? []),
    ]),
    shell,
    reports,
    fixed: recentFixes(fixed, current?.fixed ?? []),
  })
}
