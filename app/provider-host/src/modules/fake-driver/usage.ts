import type {ProviderDriver} from '@uz/contract/host'
import type {UsageReport, UsageWindow} from '@uz/contract/providers'

const HOUR_MS = 60 * 60 * 1000

const LIMIT_RESETS_IN_MS = 2 * HOUR_MS + 10 * 60 * 1000

function window(
  id: string,
  minutes: number,
  usedPercent: number,
  resetsInMs: number
): UsageWindow {
  return {
    id,
    minutes,
    model: null,
    usedPercent,
    resetsAt: new Date(Date.now() + resetsInMs).toISOString(),
  }
}

export function createFakeUsage() {
  const listeners: ((report: UsageReport) => void)[] = []

  function tell(report: UsageReport) {
    for (const listener of listeners) listener(report)
  }

  const driven: Pick<ProviderDriver, 'readUsage' | 'onUsage'> = {
    async readUsage() {
      tell({
        windows: [
          window('five_hour', 300, 34, 2 * HOUR_MS),
          window('seven_day', 10_080, 41, 3 * 24 * HOUR_MS),
        ],
        partial: false,
        onCredits: false,
        readable: true,
      })
    },
    onUsage(listener) {
      listeners.push(listener)
    },
  }

  /**
   * Reports the five-hour window full, as a refused Reply brings it, and
   * returns its reset.
   */
  function limitReached() {
    const resetsAt = new Date(Date.now() + LIMIT_RESETS_IN_MS).toISOString()
    const full = {id: 'five_hour', minutes: 300, model: null, usedPercent: 100}

    tell({
      windows: [{...full, resetsAt}],
      partial: true,
      onCredits: false,
      readable: true,
    })

    return resetsAt
  }

  return {driven, limitReached}
}
