import type {Viewport} from '@xyflow/react'

import {useLayoutEffect, useRef} from 'react'

import {START_MARGIN, TURN_WIDTH, startZoom} from '../canvas-layout'
import {PromptInput} from './PromptInput'

interface EmptyTreeProps {
  treeId: string
  onPlaced: (at: Viewport) => void
  onSent: (replyId: string) => void
}

export function EmptyTree({treeId, onPlaced, onSent}: EmptyTreeProps) {
  const pane = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const outer = pane.current
    const inner = box.current

    if (!outer || !inner) return undefined

    const observer = new ResizeObserver(() => {
      const from = outer.getBoundingClientRect()
      const to = inner.getBoundingClientRect()
      onPlaced({
        x: to.left - from.left,
        y: to.top - from.top,
        zoom: startZoom(from.width),
      })
    })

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
