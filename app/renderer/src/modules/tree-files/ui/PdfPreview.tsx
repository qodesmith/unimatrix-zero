import type {PdfFile} from '../pdf'
import type {TreeFile} from '@uz/contract/tree-files'

import {Refusal} from '#modules/bridge/main'
import {Spinner} from '#shadcn/ui/spinner'
import {useEffect, useRef, useState} from 'react'

import {usePdf} from '../preview-queries'

/** One screen each way: a page further off gives its canvas's memory back. */
const DRAW_AHEAD = '100% 0px'

interface PageProps {
  pdf: PdfFile
  number: number
  width: number
}

function Page({pdf, number, width}: PageProps) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [near, setNear] = useState(false)
  const [ratio, setRatio] = useState(`1 / ${pdf.firstPageRatio}`)

  useEffect(() => {
    const element = canvas.current

    if (!element) return undefined

    const observer = new IntersectionObserver(
      entries => {
        const isNear = entries.at(-1)?.isIntersecting === true

        // A released page keeps its height, so nothing below it moves.
        if (!isNear && element.width > 0) {
          setRatio(`${element.width} / ${element.height}`)
        }

        setNear(isNear)
      },
      // `scrollMargin` reaches past the panel's own scroll box; `rootMargin` only
      // past the window.
      {rootMargin: DRAW_AHEAD, scrollMargin: DRAW_AHEAD}
    )

    observer.observe(element)

    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const element = canvas.current

    if (!near || !element || width === 0) return undefined

    const drawing = new AbortController()

    pdf.drawPage(number, element, width, drawing.signal).catch(() => {
      // A canceled draw, or a page pdf.js can't draw: it stays blank.
    })

    return () => drawing.abort()
  }, [pdf, number, width, near])

  useEffect(() => {
    const element = canvas.current

    if (near || !element) return

    element.width = 0
    element.height = 0
  }, [near])

  return (
    <canvas
      ref={canvas}
      width={0}
      height={0}
      aria-label={`Page ${number}`}
      className="w-full rounded-sm border border-border bg-background"
      style={{aspectRatio: `auto ${ratio}`}}
    />
  )
}

function Pages({pdf}: {pdf: PdfFile}) {
  const [frame, setFrame] = useState<HTMLDivElement | null>(null)
  const [width, setWidth] = useState(0)

  useEffect(() => {
    if (!frame) return undefined

    const observer = new ResizeObserver(() => setWidth(frame.clientWidth))

    observer.observe(frame)

    return () => observer.disconnect()
  }, [frame])

  return (
    <div ref={setFrame} className="flex flex-col gap-3">
      {Array.from({length: pdf.pageCount}, (_, index) => (
        <Page key={index} pdf={pdf} number={index + 1} width={width} />
      ))}
    </div>
  )
}

export function PdfPreview({file}: {file: TreeFile}) {
  const pdf = usePdf(file)

  if (pdf.isPending) return <Spinner />

  if (pdf.isError) return <Refusal error="This PDF can’t be shown here." />

  return <Pages pdf={pdf.data} />
}
