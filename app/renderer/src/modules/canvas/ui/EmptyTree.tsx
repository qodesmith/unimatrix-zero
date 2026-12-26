import type {Viewport} from '@xyflow/react'

import {useLayoutEffect, useRef} from 'react'

import {START_MARGIN, startZoom, TURN_WIDTH} from '../canvas-layout'
import {PromptInput} from './PromptInput'

interface EmptyTreeProps {
  treeId: string
  onPlaced: (at: Viewport) => void
  onSent: (replyId: string) => void
}

function placeOf(pane: HTMLElement, box: HTMLElement): Viewport {
  const from = pane.getBoundingClientRect()
  const to = box.getBoundingClientRect()

  return {
    x: to.left - from.left,
    y: to.top - from.top,
    zoom: startZoom(from.width),
  }
}

export function EmptyTree({treeId, onPlaced, onSent}: EmptyTreeProps) {
  const pane = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const outer = pane.current
    const inner = box.current

    if (!outer || !inner) return undefined

    // The observer first calls back a frame later, and a Prompt can be sent before that.
    onPlaced(placeOf(outer, inner))

    const observer = new ResizeObserver(() => onPlaced(placeOf(outer, inner)))
    observer.observe(outer)
    observer.observe(inner)

    return () => observer.disconnect()
  }, [onPlaced])

  return (
    <div
      ref={pane}
      className="flex h-full items-center justify-center"
      style={{padding: START_MARGIN}}
    >
      <div ref={box} className="max-w-full" style={{width: TURN_WIDTH}}>
        <PromptInput treeId={treeId} parentReplyId={null} onSent={onSent} />
      </div>
    </div>
  )
}
