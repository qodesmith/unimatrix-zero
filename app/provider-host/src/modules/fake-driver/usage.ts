import type {ProviderDriver} from '@uz/contract/host'
import type {UsageReport, UsageWindow} from '@uz/contract/providers'

const HOUR_MS = 60 * 60 * 1000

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

export function createFakeUsage(): Pick<
  ProviderDriver,
  'readUsage' | 'onUsage'
> {
  const listeners: ((report: UsageReport) => void)[] = []

  return {
    async readUsage() {
      const report: UsageReport = {
        windows: [
          window('five_hour', 300, 34, 2 * HOUR_MS),
          window('seven_day', 10_080, 41, 3 * 24 * HOUR_MS),
        ],
        partial: false,
        onCredits: false,
        readable: true,
      }

      for (const listener of listeners) listener(report)
    },
    onUsage(listener) {
      listeners.push(listener)
    },
  }
}
