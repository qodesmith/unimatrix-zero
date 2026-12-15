import type {Database} from '#modules/database/main'
import type {AppEvent} from '@uz/contract/events'
import type {Model, ProviderId} from '@uz/contract/providers'

import {schema} from '#modules/database/main'
import {ModelSchema} from '@uz/contract/providers'
import {eq} from 'drizzle-orm'
import {z} from 'zod'

const ModelsSchema = z.array(ModelSchema)

/** Each connected Provider's Models, as it last listed them. */
export function createModels(db: Database, publish: (event: AppEvent) => void) {
  const {providers} = schema

  function modelsOf(provider: ProviderId): Model[] {
    const row = db
      .select({models: providers.models})
      .from(providers)
      .where(eq(providers.provider, provider))
      .get()

    return row ? ModelsSchema.parse(row.models) : []
  }

  function saveModels(provider: ProviderId, models: Model[]) {
    db.update(providers)
      .set({models})
      .where(eq(providers.provider, provider))
      .run()
    publish({type: 'MODELS_CHANGED', provider, models})
  }

  /** Keeps `needsAppUpdate` marks across relists: no list reports them. */
  function applyModels(provider: ProviderId, models: Model[]) {
    const gated = new Set(
      modelsOf(provider).flatMap(model =>
        model.needsAppUpdate ? [model.id] : []
      )
    )

    const listed = structuredClone(models)

    for (const model of listed) {
      if (gated.has(model.id)) model.needsAppUpdate = true
    }

    saveModels(provider, listed)
  }

  function markNeedsAppUpdate(provider: ProviderId, modelId: string) {
    const models = modelsOf(provider)

    const marked = models.filter(
      model =>
        !model.needsAppUpdate &&
        (model.id === modelId || model.resolvesTo === modelId)
    )

    if (marked.length === 0) return

    for (const model of marked) model.needsAppUpdate = true

    saveModels(provider, models)
  }

  return {modelsOf, applyModels, markNeedsAppUpdate}
}
