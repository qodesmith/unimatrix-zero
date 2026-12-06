const SCROLLS = new Set(['auto', 'scroll'])

function canScroll(element: Element, horizontal: boolean, delta: number) {
  const style = getComputedStyle(element)

  if (!SCROLLS.has(horizontal ? style.overflowX : style.overflowY)) {
    return false
  }

  const position = horizontal ? element.scrollLeft : element.scrollTop

  const end = horizontal
    ? element.scrollWidth - element.clientWidth
    : element.scrollHeight - element.clientHeight

  return delta < 0 ? position > 0 : position < end - 1
}

/** A pinch arrives as a wheel with `ctrlKey`, and is never a scroll. */
function scrollsInside(event: WheelEvent, boundary: Element) {
  if (event.ctrlKey) return false

  const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY)
  const delta = horizontal ? event.deltaX : event.deltaY

  if (delta === 0) return false

  for (
    let element = event.target instanceof Element ? event.target : null;
    element && element !== boundary;
    element = element.parentElement
  ) {
    if (canScroll(element, horizontal, delta)) return true
  }

  return false
}

/**
 * Returns a cancel. Listens on the viewport, which sits between the Turns and
 * the pane React Flow pans from.
 */
export function letInnerScroll(pane: HTMLElement) {
  const viewport = pane.querySelector('.react-flow__viewport')

  if (!viewport) return () => undefined

  function onWheel(event: Event) {
    if (
      event instanceof WheelEvent &&
      viewport &&
      scrollsInside(event, viewport)
    ) {
      event.stopPropagation()
    }
  }

  viewport.addEventListener('wheel', onWheel)

  return () => viewport.removeEventListener('wheel', onWheel)
}
