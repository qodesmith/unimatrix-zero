export function overlayOwnsEscape() {
  return (
    document.querySelector(
      '[role="dialog"][data-open]:not([data-slideout]), [role="alertdialog"][data-open], [role="menu"][data-open], [data-open] > [role="listbox"]'
    ) !== null
  )
}
