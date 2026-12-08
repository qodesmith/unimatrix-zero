import type {TreeIndex} from '../tree'

import {repliesUnder} from '../tree'

/**
 * A folded Fork hides its Branches, so its pill tells of a Reply streaming
 * there.
 */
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
