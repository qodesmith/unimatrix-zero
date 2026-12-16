import type {Command} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'
import type {ProviderId, Usage} from '@uz/contract/providers'

const MINUTE = 60_000

function inMinutes(minutes: number) {
  return new Date(Date.now() + minutes * MINUTE).toISOString()
}

function claudeUsage(): Usage {
  return {
    windows: [
      {
        id: 'five_hour',
        minutes: 300,
        model: null,
        usedPercent: 34,
        resetsAt: inMinutes(130),
      },
      {
        id: 'seven_day',
        minutes: 10_080,
        model: null,
        usedPercent: 54,
        resetsAt: inMinutes(3 * 24 * 60),
      },
    ],
    onCredits: false,
    readable: true,
    updatedAt: new Date().toISOString(),
  }
}

interface Saved {
  usage?: Record<ProviderId, Usage | null>
  firstLaunch?: boolean
}

export function fakeUsage(
  {usage: saved, firstLaunch}: Saved,
  publish: (event: AppEvent) => void
) {
  const usage = saved ?? {
    claude: firstLaunch ? null : claudeUsage(),
    chatgpt: null,
  }

  /** Reads the same figures again, now. */
  function refresh({provider}: Extract<Command, {type: 'usage.refresh'}>) {
    const read = usage[provider]

    if (read) {
      usage[provider] = {...read, updatedAt: new Date().toISOString()}
      publish({type: 'USAGE_UPDATED', provider, usage: usage[provider]})
    }

    return {ok: true, value: {}} as const
  }

  return {usage, refresh}
}
