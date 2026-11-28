import path from 'node:path'
import {describe, expect, it} from 'vitest'

import {replyRunningAt} from './shared'

function folderFor(treeId: string) {
  return path.join('/trees', treeId)
}

describe('placing an admin command in a Reply', () => {
  const inA = {treeId: 'a', replyId: 'reply-a'}
  const inB = {treeId: 'b', replyId: 'reply-b'}
  const streaming = [inA, inB]

  it('picks the Reply of the Tree whose folder the command runs in, or under', () => {
    expect(
      replyRunningAt(streaming, folderFor, path.join('/trees', 'b', 'src'))
    ).toBe(inB)
  })

  it('picks the one streaming Reply for a command that moved out of its folder, and none when two are streaming', () => {
    expect(replyRunningAt([inA], folderFor, '/etc')).toBe(inA)
    expect(replyRunningAt(streaming, folderFor, '/etc')).toBeNull()
    expect(replyRunningAt(streaming, folderFor, '/trees/abc')).toBeNull()
  })
})
