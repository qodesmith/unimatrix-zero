import type {Answers} from '#modules/test-main/main'
import type {AppEvent} from '@uz/contract/events'

export function fakeDiagnostics(publish: (event: AppEvent) => void): Answers {
  return {
    'diagnostics.copy': () => ({ok: true, value: {}}),
    'diagnostics.export': () => ({ok: true, value: {saved: true}}),
    'diagnostics.clear': () => ({ok: true, value: {}}),
    'diagnostics.record': () => ({ok: true, value: {}}),
    'diagnostics.dismiss-crash': () => {
      publish({type: 'CRASH_CHANGED', crash: null})

      return {ok: true, value: {}}
    },
  }
}
