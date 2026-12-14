const TAKES_FILES = '[data-takes-files]'

let over = false

const listeners = new Set<() => void>()

function carriesFiles(event: DragEvent) {
  return event.dataTransfer?.types.includes('Files') ?? false
}

/** The Input and the Theme group take dropped files for their own use. */
function intoTaker({target}: DragEvent) {
  if (!(target instanceof Element)) return false

  return target.closest(TAKES_FILES) !== null
}

function setOver(next: boolean) {
  if (over === next) return

  over = next

  for (const listener of listeners) listener()
}

function onDragOver(event: DragEvent) {
  if (!carriesFiles(event)) return

  if (intoTaker(event)) {
    setOver(false)

    return
  }

  event.preventDefault()
  setOver(true)
}

function onDragLeave(event: DragEvent) {
  if (event.relatedTarget === null) setOver(false)
}

function onDragDone() {
  setOver(false)
}

const LISTENERS = [
  ['dragover', onDragOver],
  ['dragleave', onDragLeave],
  ['drop', onDragDone],
  ['dragend', onDragDone],
] as const

/**
 * Capture, so a taker that stops the drag's propagation still hides the
 * overlay.
 */
export function subscribeFilesOver(listener: () => void) {
  if (listeners.size === 0) {
    for (const [type, handler] of LISTENERS) {
      globalThis.addEventListener(type, handler, {capture: true})
    }
  }

  listeners.add(listener)

  return () => {
    listeners.delete(listener)

    if (listeners.size > 0) return

    for (const [type, handler] of LISTENERS) {
      globalThis.removeEventListener(type, handler, {capture: true})
    }

    over = false
  }
}

/** Whether files are dragged over the window, outside a place that takes them. */
export function filesOver() {
  return over
}

/** Files dropped on the window outside a place that takes them. */
export function subscribeFilesDropped(onDrop: (files: File[]) => void) {
  function drop(event: DragEvent) {
    if (!carriesFiles(event) || intoTaker(event)) return

    event.preventDefault()
    onDrop([...(event.dataTransfer?.files ?? [])])
  }

  globalThis.addEventListener('drop', drop, {capture: true})

  return () => globalThis.removeEventListener('drop', drop, {capture: true})
}
