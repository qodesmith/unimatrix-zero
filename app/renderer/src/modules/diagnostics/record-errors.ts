import type {DescribedError} from '@uz/contract/diagnostics'

import {bridge} from '#modules/bridge/main'
import {openTreeNow} from '#modules/reports/main'
import {describeError} from '@uz/contract/diagnostics'

/**
 * Records each error nothing caught, and never prompts. A failed record is
 * dropped: one that threw or rejected would come back here as another error.
 */
export function recordErrors(
  target: EventTarget,
  roots: string[],
  record: (described: DescribedError) => Promise<void>
) {
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- anything can be thrown: describeError keeps only its class and frames
  function recordOne(thrown: unknown) {
    try {
      record(describeError(thrown, roots)).catch(() => undefined)
    } catch {
      // Dropped, as above.
    }
  }

  target.addEventListener('error', event => {
    // Chromium's ResizeObserver loop warning arrives with no error, often once a frame.
    const thrown = 'error' in event ? event.error : undefined

    if (thrown === null || thrown === undefined) return

    recordOne(thrown)
  })
  target.addEventListener('unhandledrejection', event =>
    recordOne('reason' in event ? event.reason : null)
  )
}

/** The window's own errors, with frames under the app's origin. */
export function recordWindowErrors(target: EventTarget = globalThis.window) {
  recordErrors(target, [`${globalThis.location.origin}/`], async described => {
    await bridge().send({
      type: 'diagnostics.record',
      ...described,
      ...openTreeNow(),
    })
  })
}
