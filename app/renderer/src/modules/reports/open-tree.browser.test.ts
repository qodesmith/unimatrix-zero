import {expect, it} from 'vitest'
import {renderHook} from 'vitest-browser-react'

import {
  nameOpenTree,
  openTreeNow,
  useChatOpenForReports,
  useTreeOpenForReports,
} from './open-tree'

it('keeps naming the Tree just chosen when the old canvas’s effects run late, and once it goes', async () => {
  const oldTreeId = crypto.randomUUID()
  const chosenTreeId = crypto.randomUUID()

  nameOpenTree(chosenTreeId)

  const oldCanvas = await renderHook(() => {
    useTreeOpenForReports(oldTreeId)
    useChatOpenForReports(oldTreeId, true)
  })

  expect(openTreeNow()).toEqual({treeId: chosenTreeId, chatOpen: false})

  await oldCanvas.unmount()
  expect(openTreeNow()).toEqual({treeId: chosenTreeId, chatOpen: false})
})
