import type {DescribedError} from '@uz/contract/diagnostics'

import {expect, it} from 'vitest'

import {recordErrors} from './record-errors'

const ROOT = 'app://bundle/'

function uncaught(error: Error) {
  return Object.assign(new Event('error'), {error})
}

function unhandled(reason: Error) {
  return Object.assign(new Event('unhandledrejection'), {reason})
}

it('records an uncaught error and an unhandled rejection by class and the app’s own frames', () => {
  const window = new EventTarget()
  const recorded: DescribedError[] = []

  recordErrors(window, [ROOT], async described => {
    recorded.push(described)
  })

  const thrown = new TypeError('Cannot read /Users/sam/notes.md')
  thrown.stack = [
    'TypeError: Cannot read /Users/sam/notes.md',
    `    at openTree (${ROOT}src/modules/trees/main.js:10:5)`,
  ].join('\n')

  window.dispatchEvent(uncaught(thrown))
  window.dispatchEvent(
    unhandled(new RangeError('Too far', {cause: new SyntaxError('Bad')}))
  )

  expect(recorded).toEqual([
    {
      errorClass: 'TypeError',
      causes: [],
      frames: [
        {
          module: 'src/modules/trees/main.js',
          function: 'openTree',
          line: 10,
          column: 5,
        },
      ],
    },
    {errorClass: 'RangeError', causes: ['SyntaxError'], frames: []},
  ])
})

it('skips an error event with no error, such as a ResizeObserver loop warning', () => {
  const window = new EventTarget()
  const recorded: DescribedError[] = []

  recordErrors(window, [ROOT], async described => {
    recorded.push(described)
  })

  window.dispatchEvent(Object.assign(new Event('error'), {error: null}))
  window.dispatchEvent(new Event('error'))

  expect(recorded).toEqual([])
})

it('swallows a record that fails or throws, so recording never raises an error of its own', async () => {
  const rejects = new EventTarget()
  const throws = new EventTarget()
  let attempts = 0

  recordErrors(rejects, [ROOT], async () => {
    attempts += 1
    throw new Error('The bridge is gone')
  })
  recordErrors(throws, [ROOT], () => {
    attempts += 1
    throw new Error('No bridge at all')
  })

  rejects.dispatchEvent(unhandled(new Error('First')))
  throws.dispatchEvent(uncaught(new Error('Second')))

  await new Promise(resolve => {
    setTimeout(resolve, 0)
  })
  expect(attempts).toBe(2)
})
