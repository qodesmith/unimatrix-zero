import {overlayOwnsEscape} from '#modules/overlays/main'

/** A running Summary takes Esc to stop it, whichever listener runs first. */
function summaryRunning() {
  return document.querySelector('[data-summary-running]') !== null
}

/**
 * Esc that an open dialog, menu or field takes for itself, leaving the
 * canvas's own uses of Esc alone. The slideout's Input has no use for Esc.
 */
export function escapeTakenElsewhere(event: KeyboardEvent) {
  if (event.defaultPrevented || overlayOwnsEscape() || summaryRunning()) {
    return true
  }

  const {target} = event

  return (
    target instanceof Element &&
    target.closest('input, textarea') !== null &&
    target.closest('[data-slideout]') === null
  )
}

export function filePreviewOpen() {
  return document.querySelector('[data-file-preview][data-open]') !== null
}
