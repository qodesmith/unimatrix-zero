import {use} from 'react'
import {afterEach, expect, it, vi} from 'vitest'
import {renderHook} from 'vitest-browser-react'

import {PdfOpener} from './pdf'

const ONE_PAGE = `%PDF-1.4
1 0 obj <</Type/Catalog/Pages 2 0 R>> endobj
2 0 obj <</Type/Pages/Kids[3 0 R]/Count 1>> endobj
3 0 obj <</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]>> endobj
trailer <</Root 1 0 R>>
%%EOF`

afterEach(() => {
  vi.restoreAllMocks()
})

async function opener() {
  const {result} = await renderHook(() => use(PdfOpener))

  return result.current
}

function served(body: string) {
  vi.spyOn(globalThis, 'fetch').mockImplementation(
    async () => new Response(body)
  )

  return vi.spyOn(Worker.prototype, 'terminate')
}

it('keeps a PDF open until it is closed', async () => {
  const terminated = served(ONE_PAGE)
  const open = await opener()
  const pdf = await open('/one.pdf', new AbortController().signal)

  expect(pdf).toMatchObject({pageCount: 1, firstPageRatio: 0.5})
  expect(terminated).not.toHaveBeenCalled()

  pdf.close()

  await expect.poll(() => terminated).toHaveBeenCalled()
})

it('ends pdf.js’s worker when the PDF can’t be read', async () => {
  const terminated = served('Not a PDF')
  const open = await opener()

  await expect(
    open('/broken.pdf', new AbortController().signal)
  ).rejects.toThrow('Invalid PDF structure')

  await expect.poll(() => terminated).toHaveBeenCalled()
})

it('ends pdf.js’s worker when the PDF is closed while pdf.js reads it', async () => {
  const terminated = served(ONE_PAGE)
  const closing = new AbortController()

  const post = Worker.prototype.postMessage

  // Its worker never hears of the PDF, so only the close can end this load.
  vi.spyOn(Worker.prototype, 'postMessage').mockImplementation(function (
    this: Worker,
    message: {action?: string},
    ...rest: [transfer: Transferable[]]
  ) {
    if (message.action === 'GetDocRequest') closing.abort()
    else post.call(this, message, ...rest)
  })
  const open = await opener()

  await expect(open('/one.pdf', closing.signal)).rejects.toThrow(
    /aborted|destroyed/i
  )

  await expect.poll(() => terminated).toHaveBeenCalled()
})
