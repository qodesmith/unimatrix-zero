import type {TreeIndex} from '../tree'

import {repliesUnder} from '../tree'

export function forkPillOf(
  index: TreeIndex,
  replyId: string,
  branches: number,
  folded: boolean
) {
  const streaming = folded
    ? repliesUnder(index, replyId).filter(one => one.status === 'streaming')
        .length
    : 0

  return {
    streaming: streaming > 0,
    label:
      streaming > 0
        ? `${branches} Branches, ${streaming} streaming`
        : undefined,
  }
}
