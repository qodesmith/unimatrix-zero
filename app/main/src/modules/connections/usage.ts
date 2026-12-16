import type {Database} from '#modules/database/main'
import type {AppEvent} from '@uz/contract/events'
import type {SignInRequest} from '@uz/contract/host'
import type {
  ProviderId,
  Usage,
  UsageReport,
  UsageWindow,
} from '@uz/contract/providers'

import {schema} from '#modules/database/main'
import {PROVIDER_NAMES, UsageSchema} from '@uz/contract/providers'
import {eq} from 'drizzle-orm'

function merged(last: UsageWindow[], reported: UsageWindow[]) {
  const byId = new Map(reported.map(window => [window.id, window]))
  const kept = last.map(window => byId.get(window.id) ?? window)
  const known = new Set(last.map(({id}) => id))

  return [...kept, ...reported.filter(({id}) => !known.has(id))]
}

interface UsageOptions {
  db: Database
  publish: (event: AppEvent) => void
  now: () => Date
  readUsage: (
    provider: ProviderId,
    vendorProgram: SignInRequest
  ) => Promise<void>
}

/** Each connected Provider's usage, as it last reported it. */
export function createUsage({db, publish, now, readUsage}: UsageOptions) {
  const {providers} = schema

  function rowOf(provider: ProviderId) {
    return db
      .select({usage: providers.usage})
      .from(providers)
      .where(eq(providers.provider, provider))
      .get()
  }

  function parsed(row: ReturnType<typeof rowOf>) {
    return row?.usage ? UsageSchema.parse(row.usage) : null
  }

  function usageOf(provider: ProviderId): Usage | null {
    return parsed(rowOf(provider))
  }

  function applyUsage(
    provider: ProviderId,
    {windows, partial, onCredits, readable}: UsageReport
  ) {
    const row = rowOf(provider)

    if (!row) return

    const last = parsed(row)
    const kept = partial ? merged(last?.windows ?? [], windows) : windows
    // Claude saying its read is gone brings no figures.
    const broughtNothing = partial && windows.length === 0

    const usage: Usage = {
      windows: readable ? kept : kept.filter(({model}) => model === null),
      onCredits,
      readable,
      updatedAt: broughtNothing && last ? last.updatedAt : now().toISOString(),
    }

    db.update(providers)
      .set({usage})
      .where(eq(providers.provider, provider))
      .run()
    publish({type: 'USAGE_UPDATED', provider, usage})
  }

  /** Rejects in words the user reads when the read fails. */
  async function refresh(provider: ProviderId, vendorProgram: SignInRequest) {
    try {
      await readUsage(provider, vendorProgram)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)

      throw new Error(
        `Couldn’t refresh ${PROVIDER_NAMES[provider]}’s usage: ${message}`,
        {cause: error}
      )
    }
  }

  return {
    applyUsage,
    refresh,

    /** Its figures belong to the account it was signed in as. */
    forget(provider: ProviderId) {
      if (!parsed(rowOf(provider))) return

      db.update(providers)
        .set({usage: null})
        .where(eq(providers.provider, provider))
        .run()
      publish({type: 'USAGE_UPDATED', provider, usage: null})
    },

    all(): Record<ProviderId, Usage | null> {
      return {claude: usageOf('claude'), chatgpt: usageOf('chatgpt')}
    },
  }
}
