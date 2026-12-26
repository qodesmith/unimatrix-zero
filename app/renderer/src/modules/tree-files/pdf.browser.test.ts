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

  const canvas = document.createElement('canvas')

  expect(pdf).toMatchObject({pageCount: 1, firstPageRatio: 0.5})

  await pdf.drawPage(1, canvas, 200, new AbortController().signal)

  expect(canvas.height / canvas.width).toBe(0.5)

  pdf.close()

  await expect.poll(() => terminated).toHaveBeenCalled()
})

it('ends pdf.js’s worker when the PDF can’t be read', async () => {
  const terminated = served('Not a PDF')
  const open = await opener()

  await expect(
    open('/broken.pdf', new AbortController().signal)
  ).rejects.toThrow(Error)

  await expect.poll(() => terminated).toHaveBeenCalled()
})

it('ends pdf.js’s worker when the PDF is closed while pdf.js reads it', async () => {
  const terminated = served(ONE_PAGE)
  const closing = new AbortController()
  const post = Worker.prototype.postMessage

  vi.spyOn(Worker.prototype, 'postMessage').mockImplementation(function (
    this: Worker,
    ...sent: Parameters<Worker['postMessage']>
  ) {
    closing.abort()
    post.apply(this, sent)
  })

  const open = await opener()

  await expect(open('/one.pdf', closing.signal)).rejects.toThrow(Error)

  await expect.poll(() => terminated).toHaveBeenCalled()
})
