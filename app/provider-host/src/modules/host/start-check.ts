import type {ReplyRequest} from '@uz/contract/host'
import type {ProviderId} from '@uz/contract/providers'
import type {ReplyEvent} from '@uz/contract/turns'
import type {ProgramTarget} from '@uz/vendor-program'

import {PROVIDER_NAMES} from '@uz/contract/providers'

type RunFinished = Extract<ReplyEvent, {type: 'RUN_FINISHED'}>

export type IsIntact = (program: ProgramTarget) => Promise<boolean>

/**
 * Only for a Reply that failed before any content. Judges by the app's own
 * download, never by the error's wording.
 */
export async function checkStart(
  finished: RunFinished,
  {vendorProgram: {program}}: ReplyRequest,
  provider: ProviderId,
  isIntact: IsIntact
): Promise<RunFinished> {
  if (finished.status !== 'failed' || !program) return finished

  if (await isIntact(program).catch(() => true)) return finished

  return {
    ...finished,
    failure: {
      code: 'program-wont-start',
      message: `${PROVIDER_NAMES[provider]} couldn’t start.`,
    },
  }
}
