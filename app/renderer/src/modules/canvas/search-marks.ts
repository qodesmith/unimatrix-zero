import type {TreeIndex} from './tree'
import type {ParsedQuery} from '@uz/contract/search'

import {findMatches, parseQuery} from '@uz/contract/search'
import {useEffect, useEffectEvent, useState} from 'react'

import {escapeTakenElsewhere} from './dialog-open'
import {replyOf} from './tree'

/** The `::highlight()` name `styles.css` draws. */
const HIGHLIGHT = 'search-match'

interface SearchMarks {
  turnId: string
  query: string
}

/** A new `sequence` opens the same result again. */
export interface SearchMark extends SearchMarks {
  sequence: number
}

function rangesIn(element: Element, query: ParsedQuery): Range[] {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  const ranges: Range[] = []

  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent ?? ''

    for (const {start, end} of findMatches(text, query)) {
      const range = document.createRange()
      range.setStart(node, start)
      range.setEnd(node, end)
      ranges.push(range)
    }
  }

  return ranges
}

function scroller(from: Element | null): Element | null {
  for (let at = from; at; at = at.parentElement) {
    const {overflowY} = getComputedStyle(at)

    if (
      (overflowY === 'auto' || overflowY === 'scroll') &&
      at.scrollHeight > at.clientHeight
    ) {
      return at
    }
  }

  return null
}

function scrollToMark(range: Range) {
  const box = scroller(range.startContainer.parentElement)

  if (!box) return

  const mark = range.getBoundingClientRect()
  const view = box.getBoundingClientRect()

  if (mark.top >= view.top && mark.bottom <= view.bottom) return

  box.scrollBy({top: mark.top - view.top - view.height / 3})
}

function useSearchMarks(
  marks: SearchMarks | null,
  root: HTMLElement | null,
  stopArmed: boolean,
  onCleared: () => void
) {
  const cleared = useEffectEvent(onCleared)
  const stopTakesEscape = useEffectEvent(() => stopArmed)

  useEffect(() => {
    const query = marks && parseQuery(marks.query)

    if (!marks || !query || !root) return undefined

    const selector = `[data-turn="${marks.turnId}"], [data-chat-turn="${marks.turnId}"]`
    let scrolled = false
    let frame = 0

    function mark() {
      frame = 0

      if (!root || !query) return

      const elements = [...root.querySelectorAll(selector)]
      const ranges = elements.flatMap(element => rangesIn(element, query))
      CSS.highlights.set(HIGHLIGHT, new Highlight(...ranges))

      const inChat = ranges.find(range =>
        range.startContainer.parentElement?.closest('[data-chat-turn]')
      )

      if (!scrolled && inChat) {
        scrolled = true
        scrollToMark(inChat)
      }
    }

    function onKeyDown(event: KeyboardEvent) {
      if (
        event.key !== 'Escape' ||
        escapeTakenElsewhere(event) ||
        stopTakesEscape()
      ) {
        return
      }

      event.preventDefault()
      event.stopPropagation()
      cleared()
    }

    mark()

    const observer = new MutationObserver(() => {
      frame ||= requestAnimationFrame(mark)
    })

    observer.observe(root, {
      subtree: true,
      childList: true,
      characterData: true,
    })
    // Capture, to reach Esc before the slideout closes on it.
    globalThis.addEventListener('keydown', onKeyDown, true)

    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
      globalThis.removeEventListener('keydown', onKeyDown, true)
      CSS.highlights.delete(HIGHLIGHT)
    }
  }, [marks, root])
}

interface Opener {
  index: TreeIndex
  openAt: (turnId: string) => void
  jumpTo: (replyId: string) => void
  expand: (turnId: string) => void
}

export function useSearchMark(
  searchMark: SearchMark | null,
  root: HTMLElement | null,
  stopArmed: boolean,
  {index, openAt, jumpTo, expand}: Opener
) {
  const [marks, setMarks] = useState<SearchMarks | null>(null)
  const [markedSequence, setMarkedSequence] = useState<number | null>(null)

  if (searchMark && searchMark.sequence !== markedSequence) {
    setMarkedSequence(searchMark.sequence)
    const {turnId, query} = searchMark
    const reply = replyOf(index, turnId)

    if (reply) {
      setMarks({turnId, query})
      openAt(turnId)
      jumpTo(reply.id)
      expand(turnId)
    }
  }

  useSearchMarks(marks, root, stopArmed, () => setMarks(null))
}
