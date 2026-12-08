import type {Attachment} from '@uz/contract/attachments'

import {expect, it} from 'vitest'

import {attachmentNotes} from './model-use'

const NONE: ReadonlySet<string> = new Set()

function kept(
  name: string,
  mediaType: Attachment['mediaType'],
  size: number,
  fields: Partial<Attachment> = {}
): Attachment {
  return {
    id: name,
    name,
    mediaType,
    size,
    shrunkSize: null,
    folderPath: null,
    missing: false,
    extraction: null,
    ...fields,
  }
}

function readByApp(
  text: boolean,
  pageImages: number[] = [],
  imagesStopped = false
): Attachment['extraction'] {
  return {status: 'read', version: 1, text, pageImages, imagesStopped}
}

it('says “File missing” on an attachment whose copy can’t be read, in place of what the Model does with it', () => {
  const attachments = [
    kept('shot.png', 'image/png', 3, {missing: true}),
    kept('notes.pdf', 'application/pdf', 2048, {missing: true}),
  ]

  expect(attachmentNotes(attachments, 'claude', NONE)).toEqual([
    'File missing',
    'File missing',
  ])
})

it('says a PDF goes by path when the Prompt alone passes Claude’s media budget, oldest first', () => {
  const MIB = 1024 * 1024

  const attachments = [
    kept('first.pdf', 'application/pdf', 9 * MIB),
    kept('second.pdf', 'application/pdf', 9 * MIB),
  ]

  expect(attachmentNotes(attachments, 'claude', NONE)).toEqual([
    'The AI can open this file',
    'Claude reads the whole PDF',
  ])
})

it('says what the AI reads of a file the app read, that page images stopped at 100, and that the app couldn’t read a file', () => {
  const hundred = Array.from({length: 100}, (_, at) => at + 1)
  const pdf = 'application/pdf'
  const other = 'application/octet-stream'

  const attachments = [
    kept('report.docx', other, 2048, {extraction: readByApp(true)}),
    kept('scan.pdf', pdf, 2048, {extraction: readByApp(false, [1, 2, 3])}),
    kept('paper.pdf', pdf, 2048, {extraction: readByApp(true, [4])}),
    kept('book.pdf', pdf, 2048, {
      extraction: readByApp(true, hundred, true),
    }),
    kept('long-scan.pdf', pdf, 2048, {
      extraction: readByApp(false, hundred, true),
    }),
    kept('broken.xlsx', other, 2048, {
      extraction: {status: 'failed', version: 1},
    }),
  ]

  expect(attachmentNotes(attachments, 'chatgpt', NONE)).toEqual([
    'The AI reads its text',
    'The AI reads 3 page images',
    'The AI reads its text and 1 page image',
    'The AI reads its text and 100 page images; later pages as text only',
    'The AI reads 100 page images; later pages not read',
    'Unimatrix Zero couldn’t read this file; the AI can still open it',
  ])
})
