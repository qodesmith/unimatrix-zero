import type {Database} from '#modules/database/main'
import type {HostStatus, ProviderHosts} from '#modules/provider-hosts/main'
import type {FinishedReply} from '#modules/turns/main'
import type {AppEvent} from '@uz/contract/events'
import type {SandboxProbed, SignInRequest} from '@uz/contract/host'
import type {
  Account,
  Capabilities,
  DownloadProgress,
  Model,
  ProviderId,
  ProviderStatus,
  SandboxAvailability,
  SignInFinished,
  SignInStep,
  SignInUpdate,
} from '@uz/contract/providers'
import type {RunFailure} from '@uz/contract/turns'

import {schema} from '#modules/database/main'
import {
  PROVIDER_NAMES,
  ProviderIdSchema,
  SIGN_IN_CANCELED,
  signInFailed,
} from '@uz/contract/providers'
import {eq} from 'drizzle-orm'

import {createModels} from './models'
import {createProgramTrouble} from './program-trouble'
import {createReadyAsks} from './ready-asks'
import {createUsage} from './usage'

interface ConnectionsOptions {
  db: Database
  hosts: Pick<
    ProviderHosts,
    'connect' | 'send' | 'stop' | 'signOut' | 'readUsage'
  >
  replies: {
    runningOn: (provider: ProviderId) => number
    stopAllOn: (provider: ProviderId, why: RunFailure) => void
  }
  /** Its configuration folder and every version of its vendor program. */
  removeFiles: (provider: ProviderId) => Promise<void>
  /** Replaces its vendor program with a fresh copy. */
  downloadProgram: (
    provider: ProviderId,
    signal: AbortSignal
  ) => AsyncIterable<DownloadProgress>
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
  replies,
  removeFiles,
  downloadProgram,
  publish,
  requestFor,
  openExternal,
  now,
  onReady,
}: ConnectionsOptions) {
  const {providers} = schema
  const {modelsOf, applyModels, markNeedsAppUpdate} = createModels(db, publish)
  const usage = createUsage({db, publish, now, readUsage: hosts.readUsage})
  const askOnReady = createReadyAsks({hosts, requestFor, onReady})
  const hostStatuses = new Map<ProviderId, HostStatus>()
  const capabilities = new Map<ProviderId, Capabilities>()
  const sandboxes = new Map<ProviderId, SandboxAvailability>()

  const programs = createProgramTrouble({
    downloadProgram,
    onChange: provider => publishStatus(provider),
    onDownloadEnded: provider => {
      hosts.connect(provider)
      publishStatus(provider)
    },
  })

  let signIn: SignInStep | null = null

  function accountOf(provider: ProviderId): Account | null {
    const row = db
      .select({email: providers.email, plan: providers.plan})
      .from(providers)
      .where(eq(providers.provider, provider))
      .get()

    return row ?? null
  }

  function signedOutBy(provider: ProviderId) {
    const row = db
      .select({at: providers.signedOutAt, by: providers.signedOutBy})
      .from(providers)
      .where(eq(providers.provider, provider))
      .get()

    if (!row?.at) return null

    return row.by ?? 'expiry'
  }

  function isSignedOut(provider: ProviderId) {
    return signedOutBy(provider) !== null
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
      signedOutBy: account ? signedOutBy(provider) : null,
      program: account ? programs.of(provider) : null,
    }
  }

  function publishStatus(provider: ProviderId) {
    publish({type: 'PROVIDER_STATUS', ...statusOf(provider)})
  }

  function save(provider: ProviderId, account: Account) {
    if (accountOf(provider)?.email !== account.email) usage.forget(provider)

    db.insert(providers)
      .values({provider, ...account, connectedAt: now()})
      .onConflictDoUpdate({
        target: providers.provider,
        set: {
          ...account,
          connectedAt: now(),
          signedOutAt: null,
          signedOutBy: null,
        },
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
      askOnReady(provider)
    }
  }

  function markSignedOut(
    provider: ProviderId,
    by: NonNullable<ProviderStatus['signedOutBy']>
  ) {
    if (!accountOf(provider) || isSignedOut(provider)) return

    db.update(providers)
      .set({signedOutAt: now(), signedOutBy: by})
      .where(eq(providers.provider, provider))
      .run()
    publishStatus(provider)
  }

  function markWontStart(provider: ProviderId) {
    if (accountOf(provider)) programs.wontStart(provider)
  }

  function stopReplies(provider: ProviderId, code: RunFailure['code']) {
    const name = PROVIDER_NAMES[provider]

    replies.stopAllOn(provider, {
      code,
      message:
        code === 'provider-removed'
          ? `Stopped: you removed ${name}`
          : `Stopped: you signed out of ${name}`,
    })
  }

  function signedInOrThrow(provider: ProviderId) {
    if (!accountOf(provider) || isSignedOut(provider)) {
      throw new Error(`${PROVIDER_NAMES[provider]} isn’t signed in.`)
    }
  }

  async function signOutProgram(provider: ProviderId) {
    const request = requestFor(provider)

    if (!request) throw new Error('This version has no program to sign out.')

    await hosts.signOut(provider, request)
  }

  function cancelSignIn(provider: ProviderId) {
    if (signIn?.provider !== provider) return

    signIn = null
    publish({...SIGN_IN_CANCELED, provider})
  }

  async function forget(provider: ProviderId) {
    const downloadStopped = programs.forget(provider)
    hosts.stop(provider)
    hostStatuses.delete(provider)
    capabilities.delete(provider)
    sandboxes.delete(provider)
    db.delete(providers).where(eq(providers.provider, provider)).run()
    publish({type: 'MODELS_CHANGED', provider, models: []})
    publish({type: 'USAGE_UPDATED', provider, usage: null})
    publishStatus(provider)

    await downloadStopped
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

      return {
        providers: ProviderIdSchema.options.map(statusOf),
        models,
        usage: usage.all(),
        signIn,
      }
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
      const stillRestarting =
        status === 'starting' && hostStatuses.get(provider) === 'restarting'

      hostStatuses.set(provider, stillRestarting ? 'restarting' : status)

      if (!accountOf(provider)) return

      if (status === 'failed') programs.hostFailed(provider)

      publishStatus(provider)

      if (status !== 'ready') return

      askOnReady(provider)
    },

    applyModels,
    applySandbox,
    applyUsage: usage.applyUsage,

    signedOut: isSignedOut,

    wontStart: (provider: ProviderId) => programs.has(provider),

    runningReplies: (provider: ProviderId) => replies.runningOn(provider),

    async signOut(provider: ProviderId) {
      signedInOrThrow(provider)

      // Checked before any Reply stops: its host is what signs it out.
      if (hostStatuses.get(provider) !== 'ready') {
        throw new Error(
          `${PROVIDER_NAMES[provider]} isn’t running, so it can’t sign out now.`
        )
      }

      stopReplies(provider, 'provider-signed-out')

      try {
        await signOutProgram(provider)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)

        throw new Error(
          `Couldn’t sign out of ${PROVIDER_NAMES[provider]}: ${message}`,
          {cause: error}
        )
      }

      markSignedOut(provider, 'user')
    },

    async refreshUsage(provider: ProviderId) {
      signedInOrThrow(provider)

      const request = requestFor(provider)

      if (hostStatuses.get(provider) !== 'ready' || !request) {
        throw new Error(
          `${PROVIDER_NAMES[provider]} isn’t running, so its usage can’t be refreshed now.`
        )
      }

      await usage.refresh(provider, request)
    },

    /** The Trees stay; only the app's link to the Provider goes. */
    async remove(provider: ProviderId) {
      cancelSignIn(provider)
      stopReplies(provider, 'provider-removed')

      if (accountOf(provider)) {
        // Best-effort, as the program owns its sign-in data: an expired one
        // too. A host that isn't running leaves it to the next sign-in to
        // this folder.
        await signOutProgram(provider).catch(() => undefined)
      }

      await forget(provider)

      try {
        await removeFiles(provider)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)

        throw new Error(
          `${PROVIDER_NAMES[provider]} is removed, but some of its files couldn’t be deleted: ${message}`,
          {cause: error}
        )
      }
    },

    /** Refuses at once; `finished` settles once the download ends. */
    downloadAgain(provider: ProviderId) {
      const name = PROVIDER_NAMES[provider]

      if (!accountOf(provider)) throw new Error(`${name} isn’t connected.`)

      if (programs.downloading(provider)) return {finished: Promise.resolve()}

      if (replies.runningOn(provider) > 0) {
        throw new Error(`Stop ${name}’s Replies first.`)
      }

      hosts.stop(provider)
      hostStatuses.delete(provider)

      return {finished: programs.downloadAgain(provider)}
    },

    replyFinished({provider, status, model, failure, heard}: FinishedReply) {
      if (status === 'complete' || heard) programs.ran(provider)

      if (failure?.code === 'needs-app-update') {
        markNeedsAppUpdate(provider, model)
      }

      if (failure?.code === 'signed-out') markSignedOut(provider, 'expiry')

      if (failure?.code === 'program-wont-start') markWontStart(provider)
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
