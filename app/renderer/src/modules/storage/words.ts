import type {StorageCategory} from '@uz/contract/storage'

import {formatSize} from '@uz/contract/sizes'

export const CATEGORY_LABELS = {
  messages: 'Messages',
  providerSessions: 'Provider sessions',
  attachments: 'Attachments',
  extractions: 'Extractions',
  fileHistory: 'File history',
  largeFiles: 'Large files',
  workingCopies: 'Working copies',
} satisfies Record<StorageCategory, string>

export function freedWords(bytes: number) {
  return `Deleting frees up to ${formatSize(bytes)}.`
}
