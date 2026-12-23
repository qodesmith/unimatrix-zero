import type {TreeIndex} from '../tree'

import {turnsFrom} from '../tree'

export function deleteOffered(index: TreeIndex, promptId: string) {
  return !turnsFrom(index, promptId).some(
    id => index.replyById.get(id)?.status === 'streaming'
  )
}
