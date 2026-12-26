import type {Settings} from '@uz/contract/settings'
import type {TreeFileDetails} from '@uz/contract/tree-files'

import {fakeBridge, refusedWith} from '#modules/test-main/main'
import {DEFAULT_SETTINGS} from '@uz/contract/settings'

export const treeId = '019ab3c0-5e1f-7000-8000-000000000001'

export const replyId = '019ab3c0-5e1f-7000-8000-000000000002'

export function fileDetails(
  path: string,
  fields: Partial<TreeFileDetails> = {}
): TreeFileDetails {
  return {
    id: crypto.randomUUID().replaceAll('-', ''),
    path,
    size: 12,
    change: null,
    preview: 'text',
    tooLarge: false,
    notOpened: null,
    link: false,
    onDisk: true,
    inLinkedFolder: false,
    editor: null,
    quickLook: false,
    fileManager: 'finder',
    modified: null,
    ...fields,
  }
}

interface FakeMainOptions {
  file: TreeFileDetails
  onDisk?: boolean
  thumbnail?: string
  refuses?: string
  settings?: Partial<Settings>
}

export function fakeMain({
  file,
  onDisk,
  thumbnail,
  refuses,
  settings,
}: FakeMainOptions) {
  const listed = {
    id: file.id,
    path: file.path,
    size: file.size,
    change: file.change,
  }

  function done() {
    return refuses === undefined
      ? ({ok: true, value: {}} as const)
      : refusedWith(refuses)
  }

  function savedCopy() {
    return refuses === undefined
      ? ({ok: true, value: {saved: true}} as const)
      : refusedWith(refuses)
  }

  return fakeBridge({
    greeting: () =>
      settings
        ? {
            type: 'SETTINGS_CHANGED',
            settings: {...DEFAULT_SETTINGS, ...settings},
          }
        : null,
    answers: {
      'tree-files.list': () => ({
        ok: true,
        value: {
          files: [listed],
          onDisk: onDisk ?? file.onDisk,
          endsThread: true,
        },
      }),
      'tree-file.describe': () => ({ok: true, value: file}),
      'tree-file.thumbnail': () => ({
        ok: true,
        value: {dataUrl: thumbnail ?? null},
      }),
      'tree-files.show': done,
      'tree-files.save-copy': savedCopy,
      'tree-file.open': done,
      'tree-file.reveal': done,
      'tree-file.save-copy': savedCopy,
    },
  })
}
