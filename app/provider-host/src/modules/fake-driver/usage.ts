import type {ProviderDriver} from '@uz/contract/host'
import type {UsageReport, UsageWindow} from '@uz/contract/providers'

const HOUR_MS = 60 * 60 * 1000

const LIMIT_RESETS_IN_MS = 2 * HOUR_MS + 10 * 60 * 1000

function window(
  id: string,
  minutes: number,
  usedPercent: number,
  resetsInMs: number
) {
  return {
    id,
    minutes,
    model: null,
    usedPercent,
    resetsAt: new Date(Date.now() + resetsInMs).toISOString(),
  } satisfies UsageWindow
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

  function reportLimitReached() {
    const full = window('five_hour', 300, 100, LIMIT_RESETS_IN_MS)
    tell({windows: [full], partial: true, onCredits: false, readable: true})

    return full.resetsAt
  }

  return {driven, reportLimitReached}
}
