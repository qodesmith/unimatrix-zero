import type {
  ContextMenuParams,
  MenuItemConstructorOptions,
  WebContents,
} from 'electron'

export type RightClick = Pick<
  ContextMenuParams,
  'isEditable' | 'selectionText' | 'linkURL' | 'editFlags'
>

export function offerContextMenu(
  contents: WebContents,
  popup: (items: MenuItemConstructorOptions[]) => void,
  copyText: (text: string) => Promise<void>
) {
  contents.on('context-menu', (_event, params) => {
    const items = contextMenuTemplate(params, copyText)

    if (items.length > 0) popup(items)
  })
}

export function contextMenuTemplate(
  click: RightClick,
  copyText: (text: string) => Promise<void>
): MenuItemConstructorOptions[] {
  const edits = editItems(click)

  if (click.linkURL === '') return edits

  const copyLink: MenuItemConstructorOptions = {
    label: 'Copy Link',
    click: () => void copyText(click.linkURL),
  }

  return edits.length === 0
    ? [copyLink]
    : [copyLink, {type: 'separator'}, ...edits]
}

function editItems({
  isEditable,
  selectionText,
  editFlags,
}: RightClick): MenuItemConstructorOptions[] {
  if (isEditable) {
    return [
      {role: 'cut', enabled: editFlags.canCut},
      {role: 'copy', enabled: editFlags.canCopy},
      {role: 'paste', enabled: editFlags.canPaste},
      {type: 'separator'},
      {role: 'selectAll', enabled: editFlags.canSelectAll},
    ]
  }

  if (selectionText === '') return []

  return [{role: 'copy'}, {type: 'separator'}, {role: 'selectAll'}]
}
