/** Trees picked with ⌘/Ctrl- or Shift-click; `anchor` starts a Shift run. */
export interface Selection {
  ids: readonly string[]
  anchor: string | null
}

export const NO_SELECTION: Selection = {ids: [], anchor: null}

/** Drops the picked Trees that no longer exist, such as deleted ones. */
export function withoutGone(
  selection: Selection,
  treeIds: readonly string[]
): Selection {
  const {ids, anchor} = selection

  return {
    ids: ids.filter(id => treeIds.includes(id)),
    anchor: anchor !== null && treeIds.includes(anchor) ? anchor : null,
  }
}

interface Click {
  treeId: string
  toggle: boolean
  range: boolean
}

interface View {
  /** Every Tree row on screen, top to bottom. */
  visible: readonly string[]
  openTreeId: string | null
}

function toggled(selection: Selection, treeId: string, view: View) {
  if (selection.ids.includes(treeId)) {
    return selection.ids.filter(id => id !== treeId)
  }

  const {openTreeId} = view

  const startsWithOpen =
    selection.ids.length === 0 &&
    openTreeId !== null &&
    openTreeId !== treeId &&
    view.visible.includes(openTreeId)

  return [...(startsWithOpen ? [openTreeId] : selection.ids), treeId]
}

function run(from: string, to: string, visible: readonly string[]) {
  const start = visible.indexOf(from)
  const end = visible.indexOf(to)

  if (start === -1 || end === -1) return [to]

  return visible.slice(Math.min(start, end), Math.max(start, end) + 1)
}

interface Clicked {
  selection: Selection
  opens: string | null
}

export function clicked(
  selection: Selection,
  {treeId, toggle, range}: Click,
  view: View
): Clicked {
  if (toggle) {
    return {
      selection: {ids: toggled(selection, treeId, view), anchor: treeId},
      opens: null,
    }
  }

  if (range) {
    const anchor = selection.anchor ?? view.openTreeId ?? treeId

    return {
      selection: {ids: run(anchor, treeId, view.visible), anchor},
      opens: null,
    }
  }

  return {selection: {ids: [], anchor: treeId}, opens: treeId}
}
