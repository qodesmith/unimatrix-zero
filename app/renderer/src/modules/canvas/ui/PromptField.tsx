import type {ComponentProps, PointerEvent} from 'react'

import {InputGroupTextarea} from '#shadcn/ui/input-group'
import {cn} from 'cn'
import {useRef} from 'react'

/**
 * The height the handle last set. What is typed grows the field past it,
 * unless the user dragged it shorter than what was typed: then it stays.
 */
export interface FieldSize {
  height: number
  capped: boolean
}

type PromptFieldProps = ComponentProps<typeof InputGroupTextarea> & {
  size: FieldSize | null
  onResize: (size: FieldSize | null) => void
}

interface Drag {
  y: number
  from: number
  to: number
  scale: number
  textHeight: number
}

/** The height of what is typed, whatever height the field is held at. */
function textHeight(el: HTMLTextAreaElement) {
  const {minHeight, maxHeight} = el.style

  el.style.minHeight = '0'
  el.style.maxHeight = 'none'
  const height = el.scrollHeight
  el.style.minHeight = minHeight
  el.style.maxHeight = maxHeight

  return height
}

function sizeStyle(size: FieldSize | null) {
  if (size === null) return undefined

  const height = `max(3.5rem, ${size.height}px)`

  return {
    minHeight: height,
    maxHeight: size.capped ? height : `max(40vh, ${size.height}px)`,
  }
}

export function PromptField({
  size,
  onResize,
  className,
  ...props
}: PromptFieldProps) {
  const drag = useRef<Drag | null>(null)

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    const el = event.currentTarget.parentElement?.querySelector('textarea')

    if (!el) return

    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = {
      y: event.clientY,
      from: el.offsetHeight,
      to: el.offsetHeight,
      // The canvas scales its nodes by its zoom.
      scale: el.getBoundingClientRect().height / el.offsetHeight,
      textHeight: textHeight(el),
    }
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const {current} = drag

    if (!current) return

    const to = current.from + (event.clientY - current.y) / current.scale

    if (to === current.to) return

    current.to = to
    onResize({height: to, capped: true})
  }

  function onPointerUp() {
    const done = drag.current

    drag.current = null

    if (!done || done.to === done.from) return

    onResize({height: done.to, capped: done.to < done.textHeight})
  }

  return (
    <div className="relative w-full">
      <InputGroupTextarea
        style={sizeStyle(size)}
        className={cn(
          'max-h-[40vh] min-h-14 overflow-y-auto px-3 text-sm md:text-sm',
          className
        )}
        {...props}
      />
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize the Prompt field"
        className="nodrag group/handle absolute inset-x-0 -bottom-1.5 flex h-3 cursor-ns-resize items-center justify-center"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onDoubleClick={() => onResize(null)}
      >
        <div className="h-1 w-10 rounded-full bg-border transition-colors group-hover/handle:bg-muted-foreground" />
      </div>
    </div>
  )
}
