import type {Prompt} from '@uz/contract/turns'

import {fromPartial} from '@total-typescript/shoehorn'
import {expect, it} from 'vitest'

import {threadSummaryTitle} from './summary-title'

it('names a Thread Summary by its Prompt’s first line, shortened', () => {
  expect(
    threadSummaryTitle({
      text: '  Plan the garden beds for spring and summer\nthen water',
      attachments: [],
    })
  ).toBe('Summary up to “Plan the garden beds for spring…”')
})

it('names a Thread Summary by its first attachment when the Prompt has no text', () => {
  const prompt = fromPartial<Prompt>({
    text: ' ',
    attachments: [{name: 'Q3 budget.pdf'}, {name: 'notes.txt'}],
  })

  expect(threadSummaryTitle(prompt)).toBe('Summary up to “Q3 budget.pdf”')
})

it('names a Thread Summary by the chosen Reply when it has no Prompt text or attachment', () => {
  expect(threadSummaryTitle({text: '', attachments: []})).toBe(
    'Summary up to the chosen Reply'
  )
  expect(threadSummaryTitle(undefined)).toBe('Summary up to the chosen Reply')
})
