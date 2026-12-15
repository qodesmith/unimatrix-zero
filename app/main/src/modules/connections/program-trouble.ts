import type {
  DownloadProgress,
  ProgramTrouble,
  ProviderId,
} from '@uz/contract/providers'

interface ProgramTroubleOptions {
  downloadProgram: (
    provider: ProviderId,
    signal: AbortSignal
  ) => AsyncIterable<DownloadProgress>
  onChange: (provider: ProviderId) => void
  /** Told once a download ends, whatever its outcome, unless it was canceled. */
  onDownloadEnded: (provider: ProviderId) => void
}

interface Download {
  abort: AbortController
  ended: Promise<void>
}

/** Whose vendor program won't start, and the downloads that replace it. */
export function createProgramTrouble({
  downloadProgram,
  onChange,
  onDownloadEnded,
}: ProgramTroubleOptions) {
  const troubles = new Map<ProviderId, ProgramTrouble>()
  const downloads = new Map<ProviderId, Download>()
  /** Downloaded again and not run since: trouble now is the fresh copy's. */
  const downloadedAgain = new Set<ProviderId>()

  function set(provider: ProviderId, trouble: ProgramTrouble) {
    troubles.set(provider, trouble)
    onChange(provider)
  }

  async function download(provider: ProviderId, entry: Download) {
    const {abort} = entry

    try {
      for await (const progress of downloadProgram(provider, abort.signal)) {
        if (abort.signal.aborted) return

        set(provider, {state: 'downloading', progress})
      }

      if (abort.signal.aborted) return

      downloadedAgain.add(provider)
      troubles.delete(provider)
    } catch (error) {
      if (abort.signal.aborted) return

      troubles.set(provider, {
        state: 'download-failed',
        message: error instanceof Error ? error.message : String(error),
      })
    } finally {
      if (downloads.get(provider) === entry) downloads.delete(provider)
    }

    onDownloadEnded(provider)
  }

  return {
    of: (provider: ProviderId) => troubles.get(provider) ?? null,

    has: (provider: ProviderId) => troubles.has(provider),

    downloading: (provider: ProviderId) => downloads.has(provider),

    wontStart(provider: ProviderId) {
      if (downloads.has(provider)) return

      set(provider, {
        state: downloadedAgain.has(provider)
          ? 'still-wont-start'
          : 'wont-start',
      })
    },

    /** Its host's restarts ran out: after a fresh copy, that copy's at fault. */
    hostFailed(provider: ProviderId) {
      if (downloadedAgain.has(provider)) {
        troubles.set(provider, {state: 'still-wont-start'})
      }
    },

    /** It ran: trouble after this is no longer the fresh copy's. */
    ran(provider: ProviderId) {
      downloadedAgain.delete(provider)
    },

    async downloadAgain(provider: ProviderId) {
      const entry: Download = {
        abort: new AbortController(),
        ended: Promise.resolve(),
      }

      downloads.set(provider, entry)
      set(provider, {state: 'downloading', progress: null})
      entry.ended = download(provider, entry)

      await entry.ended
    },

    /** Settles once a download under way has stopped writing its files. */
    async forget(provider: ProviderId) {
      const entry = downloads.get(provider)
      entry?.abort.abort()
      downloads.delete(provider)
      troubles.delete(provider)
      downloadedAgain.delete(provider)

      await entry?.ended
    },
  }
}
