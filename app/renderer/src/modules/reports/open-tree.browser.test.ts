import {expect, it} from 'vitest'
import {renderHook} from 'vitest-browser-react'

import {
  openTreeNow,
  setOpenTreeForReports,
  useChatOpenForReports,
  useTreeOpenForReports,
} from './open-tree'

it('keeps naming the Tree just chosen when the old canvas’s effects run late, and once it goes', async () => {
  const oldTreeId = crypto.randomUUID()
  const chosenTreeId = crypto.randomUUID()

  setOpenTreeForReports(chosenTreeId)

  const oldCanvas = await renderHook(() => {
    useTreeOpenForReports(oldTreeId)
    useChatOpenForReports(oldTreeId, true)
  })

  expect(openTreeNow()).toEqual({treeId: chosenTreeId, chatOpen: false})

  await oldCanvas.unmount()
  expect(openTreeNow()).toEqual({treeId: chosenTreeId, chatOpen: false})
})

it('keeps chat mode open when the open Tree is chosen again', async () => {
  const treeId = crypto.randomUUID()

  setOpenTreeForReports(treeId)
  await renderHook(() => {
    useTreeOpenForReports(treeId)
    useChatOpenForReports(treeId, true)
  })
  setOpenTreeForReports(treeId)

  expect(openTreeNow()).toEqual({treeId, chatOpen: true})
})
