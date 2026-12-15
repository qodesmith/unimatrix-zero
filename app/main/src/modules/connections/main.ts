import type {Database} from '#modules/database/main'
import type {HostStatus, ProviderHosts} from '#modules/provider-hosts/main'
import type {FinishedReply} from '#modules/turns/main'
import type {AppEvent} from '@uz/contract/events'
import type {SandboxProbed, SignInRequest} from '@uz/contract/host'
import type {
  Account,
  Capabilities,
  Model,
  ProviderId,
  ProviderStatus,
  SandboxAvailability,
  SignInFinished,
  SignInStep,
  SignInUpdate,
} from '@uz/contract/providers'

import {schema} from '#modules/database/main'
import {
  ModelSchema,
  PROVIDER_NAMES,
  ProviderIdSchema,
  signInFailed,
} from '@uz/contract/providers'
import {eq} from 'drizzle-orm'
import {z} from 'zod'

const ModelsSchema = z.array(ModelSchema)

interface ConnectionsOptions {
  db: Database
  hosts: Pick<ProviderHosts, 'connect' | 'send' | 'stop'>
  publish: (event: AppEvent) => void
  requestFor: (provider: ProviderId) => SignInRequest | null
  openExternal: (url: string) => void
  now: () => Date
  /** Told once a Provider connects, and each time its host is ready after. */
  onReady: (provider: ProviderId) => void
}

export type Connections = ReturnType<typeof createConnections>

export function createConnections({
  db,
  hosts,
  publish,
  requestFor,
  openExternal,
  now,
  onReady,
}: ConnectionsOptions) {
  const {providers} = schema
  const hostStatuses = new Map<ProviderId, HostStatus>()
  const capabilities = new Map<ProviderId, Capabilities>()
  const sandboxes = new Map<ProviderId, SandboxAvailability>()
  let signIn: SignInStep | null = null

  function accountOf(provider: ProviderId): Account | null {
    const row = db
      .select({email: providers.email, plan: providers.plan})
      .from(providers)
      .where(eq(providers.provider, provider))
      .get()

    return row ?? null
  }

  function isSignedOut(provider: ProviderId) {
    const row = db
      .select({signedOutAt: providers.signedOutAt})
      .from(providers)
      .where(eq(providers.provider, provider))
      .get()

    return (row?.signedOutAt ?? null) !== null
  }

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

  function connectedStatus(provider: ProviderId): ProviderStatus['status'] {
    return isSignedOut(provider)
      ? 'signed-out'
      : (hostStatuses.get(provider) ?? 'starting')
  }

  function statusOf(provider: ProviderId): ProviderStatus {
    const account = accountOf(provider)

    return {
      provider,
      status: account ? connectedStatus(provider) : 'not-connected',
      account,
      capabilities: account ? (capabilities.get(provider) ?? null) : null,
      sandbox: account ? (sandboxes.get(provider) ?? null) : null,
    }
  }

  function publishStatus(provider: ProviderId) {
    publish({type: 'PROVIDER_STATUS', ...statusOf(provider)})
  }

  function save(provider: ProviderId, account: Account) {
    db.insert(providers)
      .values({provider, ...account, connectedAt: now()})
      .onConflictDoUpdate({
        target: providers.provider,
        set: {...account, connectedAt: now(), signedOutAt: null},
      })
      .run()
  }

  function applySandbox(
    provider: ProviderId,
    {sandbox, replyMode}: SandboxProbed
  ) {
    sandboxes.set(provider, sandbox)
    publishStatus(provider)

    if (replyMode !== undefined && !sandbox.available) {
      publish({
        type: 'SANDBOX_OFF_AT_REPLY',
        provider,
        reason: sandbox.reason,
        permissionMode: replyMode,
      })
    }
  }

  function ask(provider: ProviderId, type: 'models.list' | 'sandbox.probe') {
    const vendorProgram = requestFor(provider)

    if (!vendorProgram) return

    try {
      hosts.send(provider, {type, vendorProgram})
    } catch {
      // The next time the host is ready asks again.
    }
  }

  function finish(provider: ProviderId, update: SignInFinished) {
    signIn = null

    if (update.outcome === 'connected') {
      save(provider, update.account)
    } else if (!accountOf(provider)) {
      hosts.stop(provider)
      hostStatuses.delete(provider)
    }

    publish({...update, provider})

    if (update.outcome === 'connected') {
      publishStatus(provider)
      ask(provider, 'models.list')
      ask(provider, 'sandbox.probe')
      onReady(provider)
    }
  }

  /** Its sign-in expired: only signing in again brings it back. */
  function markSignedOut(provider: ProviderId) {
    if (!accountOf(provider) || isSignedOut(provider)) return

    db.update(providers)
      .set({signedOutAt: now()})
      .where(eq(providers.provider, provider))
      .run()
    publishStatus(provider)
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

  function connecting(provider: ProviderId) {
    if (signIn?.provider !== provider) {
      throw new Error(`${PROVIDER_NAMES[provider]} isn’t being connected.`)
    }

    return signIn
  }

  return {
    models: modelsOf,

    snapshot() {
      const models: Record<ProviderId, Model[]> = {
        claude: modelsOf('claude'),
        chatgpt: modelsOf('chatgpt'),
      }

      return {providers: ProviderIdSchema.options.map(statusOf), models, signIn}
    },

    readyProviders(): ProviderId[] {
      return ProviderIdSchema.options.filter(
        provider => statusOf(provider).status === 'ready'
      )
    },

    startConnected() {
      for (const {provider} of db
        .select({provider: providers.provider})
        .from(providers)
        .all()) {
        hosts.connect(provider)
      }
    },

    connect(provider: ProviderId) {
      const name = PROVIDER_NAMES[provider]

      if (signIn) {
        throw new Error(
          `You can connect ${name} once ${PROVIDER_NAMES[signIn.provider]} is done.`
        )
      }

      if (accountOf(provider) && !isSignedOut(provider)) {
        throw new Error(`${name} is already connected.`)
      }

      const request = requestFor(provider)

      if (!request) {
        throw new Error(`${name} can’t be connected in this version yet.`)
      }

      hosts.connect(provider)
      hosts.send(provider, {type: 'sign-in.start', request})
      signIn = {type: 'SIGN_IN_STEP', provider, step: 'get-ready'}
      publish(signIn)
    },

    openPage(provider: ProviderId) {
      const {url} = connecting(provider)

      if (!url) throw new Error('The sign-in page isn’t ready yet.')

      openExternal(url)
      hosts.send(provider, {type: 'sign-in.page-opened'})
    },

    submitCode(provider: ProviderId, code: string) {
      connecting(provider)
      hosts.send(provider, {type: 'sign-in.code', code})
    },

    cancel(provider: ProviderId) {
      connecting(provider)
      hosts.send(provider, {type: 'sign-in.cancel'})
    },

    applySignInUpdate(provider: ProviderId, update: SignInUpdate) {
      if (signIn?.provider !== provider) return

      if (update.type === 'SIGN_IN_FINISHED') {
        finish(provider, update)

        return
      }

      const {openPage, ...step} = update

      if (openPage && step.url) openExternal(step.url)

      signIn = {...step, provider}
      publish(signIn)
    },

    /** Told just before the host is ready, whose status then carries them. */
    applyCapabilities(provider: ProviderId, reported: Capabilities) {
      capabilities.set(provider, reported)
    },

    /** A host started again after a crash stays `restarting` until it's ready. */
    applyHostStatus(provider: ProviderId, status: HostStatus) {
      const coming =
        status === 'starting' && hostStatuses.get(provider) === 'restarting'

      hostStatuses.set(provider, coming ? 'restarting' : status)

      if (!accountOf(provider)) return

      publishStatus(provider)

      if (status !== 'ready') return

      ask(provider, 'models.list')
      ask(provider, 'sandbox.probe')
      onReady(provider)
    },

    applyModels,
    applySandbox,

    signedOut: isSignedOut,

    replyFinished({provider, model, failure}: FinishedReply) {
      if (failure?.code === 'needs-app-update') {
        markNeedsAppUpdate(provider, model)
      }

      if (failure?.code === 'signed-out') markSignedOut(provider)
    },

    hostCrashed(provider: ProviderId) {
      if (signIn?.provider !== provider) return

      finish(
        provider,
        signInFailed(
          'failed',
          `${PROVIDER_NAMES[provider]} stopped unexpectedly.`
        )
      )
    },
  }
}
