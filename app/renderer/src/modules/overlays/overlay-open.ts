/**
 * An open dialog (Base UI's `data-open`), menu or list owns Esc; the slideout
 * shares it, so it doesn't count.
 */
export function overlayOwnsEscape() {
  return (
    document.querySelector(
      '[role="dialog"][data-open]:not([data-slideout]), [role="alertdialog"][data-open], [role="menu"][data-open], [data-open] > [role="listbox"]'
    ) !== null
  )
}
