import type {CommandError} from '@uz/contract/commands'

import {Store} from '@tanstack/react-store'

type Saved<T> = {ok: true; value: T} | {ok: false; error: CommandError}

export type OptimisticStore<T extends object> = ReturnType<
  typeof createOptimisticStore<T>
>

/**
 * Shows what main last confirmed, with every change it hasn't answered yet on
 * top. So a refusal takes back only its own keys, and an older answer never
 * undoes a newer change.
 */
export function createOptimisticStore<T extends object>(initial: T) {
  const store = new Store<T>(initial)
  let confirmed = initial
  let unanswered: {changes: Partial<T>}[] = []
  let sent = 0
  let newestAnswer = 0

  function show() {
    store.setState(() => {
      const shown = {...confirmed}

      for (const {changes} of unanswered) Object.assign(shown, changes)

      return shown
    })
  }

  function confirm(value: T) {
    confirmed = value
    show()
  }

  async function update<S extends Saved<T>>(
    changes: Partial<T>,
    save: () => Promise<S>
  ): Promise<S> {
    const change = {changes}
    const sequence = ++sent
    unanswered = [...unanswered, change]
    show()

    try {
      const outcome = await save()

      if (outcome.ok && sequence > newestAnswer) {
        newestAnswer = sequence
        confirmed = outcome.value
      }

      return outcome
    } finally {
      unanswered = unanswered.filter(one => one !== change)
      show()
    }
  }

  return {store, confirm, update}
}
