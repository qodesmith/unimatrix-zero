import type {Bridge} from '@uz/contract/bridge'
import type {Command} from '@uz/contract/commands'

import {
  useChatOpenForReports,
  useTreeOpenForReports,
} from '#modules/reports/main'
import {fromPartial} from '@total-typescript/shoehorn'
import {expect, it} from 'vitest'
import {renderHook} from 'vitest-browser-react'

import {recordWindowErrors} from './record-errors'

it('records with an error the Tree the canvas shows and whether chat mode is open then, and none once the canvas goes', async () => {
  const sent: Command[] = []

  globalThis.window.uz = fromPartial<Bridge>({
    send: async (command: Command) => {
      sent.push(command)

      return {ok: true, value: {}}
    },
  })

  // Its own target: Vitest fails the run on an error the window reports.
  const target = new EventTarget()
  recordWindowErrors(target)

  function fail() {
    target.dispatchEvent(new ErrorEvent('error', {error: new Error('Oops')}))
  }

  const treeId = crypto.randomUUID()

  const canvas = await renderHook(() => {
    useTreeOpenForReports(treeId)
    useChatOpenForReports(treeId, true)
  })

  fail()
  await canvas.unmount()
  fail()

  expect(sent).toEqual([
    expect.objectContaining({
      type: 'diagnostics.record',
      errorClass: 'Error',
      treeId,
      chatOpen: true,
    }),
    expect.objectContaining({treeId: null, chatOpen: false}),
  ])
})
