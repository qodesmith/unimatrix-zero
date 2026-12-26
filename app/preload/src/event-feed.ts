import type {AppEvent} from '@uz/contract/events'

type Listener = (event: AppEvent) => void

/**
 * Shares the window's one subscription among its listeners. Main answers each
 * ask with a `SNAPSHOT` in order with its other events, so a listener that
 * waits for one then misses nothing, and the listeners before it keep the state
 * they have.
 */
export function createEventFeed(askForSnapshot: () => void) {
  const joined = new Set<{listener: Listener}>()
  const waiting = new Set<{listener: Listener}>()
  let asked = false

  function deliver(event: AppEvent) {
    const answersAsk = asked && event.type === 'SNAPSHOT'
    const to = [...(answersAsk ? waiting : joined)]

    if (answersAsk) {
      asked = false
      waiting.clear()

      for (const one of to) joined.add(one)
    }

    for (const {listener} of to) listener(event)
  }

  function subscribe(listener: Listener) {
    const one = {listener}
    waiting.add(one)

    if (!asked) {
      asked = true
      askForSnapshot()
    }

    return () => {
      waiting.delete(one)
      joined.delete(one)
    }
  }

  return {deliver, subscribe}
}
