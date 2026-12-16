import type {UsageAsked} from './usage'
import type {SDKMessage} from '@anthropic-ai/claude-agent-sdk'
import type {UsageReport} from '@uz/contract/providers'

import {usageOfAnswer, usageOfRateLimit} from './usage'

export interface UsageReader {
  usage(): Promise<UsageAsked>
}

export type UsageFeed = ReturnType<typeof createUsageFeed>

export function createUsageFeed() {
  const listeners: ((report: UsageReport) => void)[] = []
  let readable = true
  let onCredits = false

  function tell(told: UsageReport) {
    ;({onCredits} = told)

    for (const listener of listeners) listener(told)
  }

  function report(asked: UsageAsked) {
    if (asked) {
      tell(usageOfAnswer(asked.answer))

      return
    }

    readable = false
    tell({windows: [], partial: true, onCredits, readable})
  }

  function on(listener: (told: UsageReport) => void) {
    listeners.push(listener)
  }

  function seen(message: SDKMessage) {
    if (message.type !== 'rate_limit_event') return

    tell(usageOfRateLimit(message.rate_limit_info, readable))
  }

  /** Rejects when the read fails. */
  async function readOn(reader: UsageReader) {
    report(await reader.usage())
  }

  return {on, seen, report, readOn}
}
