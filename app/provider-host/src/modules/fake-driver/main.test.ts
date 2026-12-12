import type {OneShotRequest} from '@uz/contract/host'

import {expect, it} from 'vitest'

import {createFakeDriver} from './main'

const WORDS_BEFORE_TROUBLE = 12

function asked(prompt: string, stream?: boolean): OneShotRequest {
  return {
    model: 'fake',
    prompt,
    vendorProgram: {program: null, configDir: '/fake'},
    ...(stream === undefined ? {} : {stream}),
  }
}

function summarize(prompt: string, signal = new AbortController().signal) {
  const deltas: string[] = []

  const answer = createFakeDriver({delayMs: 0}).runOneShot(
    asked(prompt, true),
    signal,
    delta => deltas.push(delta)
  )

  return {deltas, answer}
}

it('streams a Summary whose deltas join back to the answer it returns', async () => {
  const {deltas, answer} = summarize('Sum up this Thread.')
  const whole = await answer

  expect(deltas.length).toBeGreaterThan(WORDS_BEFORE_TROUBLE)
  expect(deltas.join('')).toBe(whole)
})

it('fails a Summary asked with /fail after streaming its first words', async () => {
  const {deltas, answer} = summarize('Sum up /fail')

  await expect(answer).rejects.toThrow('The fake Provider failed on purpose.')
  expect(deltas).toHaveLength(WORDS_BEFORE_TROUBLE)
})

it('holds a Summary asked with /hang after its first words until it is stopped', async () => {
  const stop = new AbortController()
  const {deltas, answer} = summarize('Sum up /hang', stop.signal)

  await expect(
    Promise.race([
      answer.then(() => 'ended').catch(() => 'ended'),
      new Promise(resolve => {
        setTimeout(resolve, 0, 'hanging')
      }),
    ])
  ).resolves.toBe('hanging')
  expect(deltas).toHaveLength(WORDS_BEFORE_TROUBLE)

  stop.abort()

  await expect(answer).rejects.toThrow('The fake Provider stopped.')
})

it('answers a one-shot that doesn’t stream with no deltas', async () => {
  const deltas: string[] = []

  await expect(
    createFakeDriver({delayMs: 0}).runOneShot(
      asked('Name this Tree.'),
      new AbortController().signal,
      delta => deltas.push(delta)
    )
  ).resolves.toBe('A fake one-shot answer.')
  expect(deltas).toEqual([])
})
