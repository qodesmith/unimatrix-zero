import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, expect, it} from 'vitest'
import {z} from 'zod'

import {savedAnswer} from './review-pr-saved.ts'

let folder = ''

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-review-pr-test-'))
})

afterEach(() => {
  fs.rmSync(folder, {recursive: true})
})

type Outcome =
  | {kind: 'answered'; answer: string}
  | {kind: 'failed'; reason: string}

async function answerTo(material: string, outcome: Outcome) {
  return savedAnswer({
    folder,
    name: 'design',
    material: [material],
    schema: z.string(),
    ask: async () => outcome,
  })
}

it('reuses the answer to the same material', async () => {
  await answerTo('commit a', {kind: 'answered', answer: 'first'})

  expect(
    await answerTo('commit a', {kind: 'answered', answer: 'second'})
  ).toEqual({kind: 'answered', answer: 'first'})
})

it('asks again once the PR has changed', async () => {
  await answerTo('commit a', {kind: 'answered', answer: 'first'})

  expect(
    await answerTo('commit b', {kind: 'answered', answer: 'second'})
  ).toEqual({kind: 'answered', answer: 'second'})
})

it('asks again after a failure', async () => {
  await answerTo('commit a', {kind: 'failed', reason: 'usage limit'})

  expect(
    await answerTo('commit a', {kind: 'answered', answer: 'second'})
  ).toEqual({kind: 'answered', answer: 'second'})
})
