import type {UpdateEvent} from './update/machine'
import type {CommandResult} from '@uz/contract/commands'
import type {Update, UpdateFailure} from '@uz/contract/updates'

import {UnverifiedUpdate} from '@uz/app-bundle/download'
import {NotEnoughSpace, ProgramMismatch} from '@uz/vendor-program'

import {initialUpdate, updateTransition} from './update/machine'

export {bundleUpdates} from './bundle-updates'

export {removeOldBundles} from './old-bundles'

const CHECK_EVERY_MS = 4 * 60 * 60 * 1000

export interface FoundUpdate {
  version: string
  download: (onPercent: (percent: number) => void) => Promise<void>
  hasPrograms: () => Promise<boolean>
}

export interface Found {
  update: FoundUpdate | null
  /** Why a newer version that is out can't be offered. */
  blocked: 'needs-reinstall' | 'failed-here' | null
}

interface UpdatesDeps {
  find: () => Promise<Found>
  checksOn: () => boolean
  onChange: (update: Update) => void
  restart: () => void
  every: (ms: number, run: () => void) => void
}

type CheckOutcome = CommandResult<'updates.check'>['outcome']

export type Updates = ReturnType<typeof createUpdates>

function failureOf(
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- whatever the download threw
  error: unknown
): UpdateFailure {
  if (error instanceof UnverifiedUpdate || error instanceof ProgramMismatch) {
    return {reason: 'unverified'}
  }

  return {
    reason: 'unfinished',
    noSpace:
      error instanceof NotEnoughSpace
        ? {bytes: error.bytes, free: error.free}
        : null,
  }
}

function report(
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- whatever the check or the download threw
  error: unknown
) {
  process.stderr.write(`Updates: ${String(error)}\n`)
}

export function createUpdates({
  find,
  checksOn,
  onChange,
  restart,
  every,
}: UpdatesDeps) {
  let state = initialUpdate
  let found: FoundUpdate | null = null

  function send(event: UpdateEvent) {
    const before = state
    state = updateTransition(before, event)

    if (state === before) return false

    onChange(state)

    return true
  }

  async function look(): Promise<CheckOutcome> {
    const {update, blocked} = await find()

    if (update && send({type: 'found', version: update.version})) found = update

    if (state.status !== 'none') return 'found'

    return blocked ?? 'latest'
  }

  function lookUnasked() {
    if (checksOn()) look().catch(report)
  }

  async function run(update: FoundUpdate) {
    try {
      await update.download(percent => send({type: 'progressed', percent}))
      send({type: 'downloaded'})
    } catch (error) {
      report(error)
      send({type: 'failed', failure: failureOf(error)})
    }
  }

  return {
    current: () => state,

    start() {
      lookUnasked()
      every(CHECK_EVERY_MS, lookUnasked)
    },

    async check() {
      try {
        return {outcome: await look()}
      } catch (error) {
        report(error)

        throw new Error(
          error instanceof UnverifiedUpdate
            ? 'This update couldn’t be verified. Reinstall from unimatrixzero.dev.'
            : 'Couldn’t check for updates. Check your connection and try again.',
          {cause: error}
        )
      }
    },

    download() {
      if (found && send({type: 'started'})) void run(found)
    },

    dismissFailure() {
      send({type: 'dismissed'})
    },

    async restart() {
      if (!found || state.status !== 'ready') return

      // A Provider connected since the download needs its program too.
      if (await found.hasPrograms()) restart()
      else if (send({type: 'started'})) void run(found)
    },
  }
}
