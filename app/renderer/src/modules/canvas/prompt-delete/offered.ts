import type {TreeIndex} from '../tree'

import {turnsFrom} from '../tree'

/** Offered only while none of the Replies below streams: main refuses then too. */
export function deleteOffered(index: TreeIndex, promptId: string) {
  return !turnsFrom(index, promptId).some(
    id => index.replyById.get(id)?.status === 'streaming'
  )
}
