import type {PlannedClaim, TreeFiles} from '#modules/tree-files/main'

import {notEnoughSpaceFor} from '@uz/contract/sizes'

const WORDS = {
  send: {action: 'Sending this Prompt', nextStep: 'send it again'},
  retry: {action: 'Retrying this Reply', nextStep: 'Retry'},
}

export async function refuseUnfit(
  treeFiles: Pick<TreeFiles, 'lackingSpaceFor'>,
  claim: PlannedClaim | null,
  doing: keyof typeof WORDS
) {
  const lacking = claim && (await treeFiles.lackingSpaceFor(claim))

  if (!lacking) return

  const {action, nextStep} = WORDS[doing]
  const {needed, free} = lacking

  throw new Error(
    `${notEnoughSpaceFor(action, needed, free)}. Free up space, then ${nextStep}.`
  )
}
