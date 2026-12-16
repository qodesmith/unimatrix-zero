import {describe, expect, it} from 'vitest'

import {describeError, framesOf} from './stack'

const ROOTS = ['file:///Users/ada/Apps/Unimatrix Zero/app/', 'app://bundle/']

describe('framesOf', () => {
  it('keeps the app’s own frames relative to their root, and drops the message, vendor code and Node’s own', () => {
    const stack = [
      'TypeError: cannot read /Users/ada/secret.txt',
      '    at at /Users/ada/notes.md:1:1',
      '    at readTree (file:///Users/ada/Apps/Unimatrix Zero/app/main/dist/main.js:120:7)',
      '    at file:///Users/ada/Apps/Unimatrix Zero/app/node_modules/zod/index.js:3:9',
      '    at async Object.load [as run] (app://bundle/assets/index.js?v=3:40:2)',
      '    at new Store (app://bundle/assets/store.js#top:8:1)',
      '    at app://bundle/assets/boot.js:1:5',
      '    at process.processTicksAndRejections (node:internal/process/task_queues:105:5)',
    ].join('\n')

    expect(framesOf(stack, ROOTS)).toEqual([
      {module: 'main/dist/main.js', function: 'readTree', line: 120, column: 7},
      {module: 'assets/index.js', function: 'Object.load', line: 40, column: 2},
      {module: 'assets/store.js', function: 'Store', line: 8, column: 1},
      {module: 'assets/boot.js', function: '<anonymous>', line: 1, column: 5},
    ])
  })

  it('names a function anonymous when its name could carry text', () => {
    const stack = '    at eval "rm -rf ~" (app://bundle/assets/index.js:1:1)'

    expect(framesOf(stack, ROOTS)).toEqual([
      {module: 'assets/index.js', function: '<anonymous>', line: 1, column: 1},
    ])
  })
})

describe('describeError', () => {
  it('keeps class names from the cause chain and AggregateError members, never a message', () => {
    class TreeUnreadable extends Error {}

    const error = new AggregateError(
      [new RangeError('/Users/ada/a'), new TypeError('b')],
      'secret',
      {cause: new TreeUnreadable('secret', {cause: new SyntaxError('c')})}
    )

    const described = describeError(error, ROOTS)

    expect(described.errorClass).toBe('AggregateError')
    expect(described.causes).toEqual([
      'RangeError',
      'TypeError',
      'TreeUnreadable',
      'SyntaxError',
    ])
    expect(JSON.stringify(described)).not.toContain('secret')
  })

  it('stops at a cause chain that loops back', () => {
    const first = new Error('a')
    const second = new TypeError('b', {cause: first})

    first.cause = second

    expect(describeError(first, ROOTS).causes).toEqual(['TypeError'])
  })

  it('names a thrown value that isn’t an Error without keeping it', () => {
    expect(describeError('token=abc', ROOTS)).toEqual({
      errorClass: 'NonError',
      causes: [],
      frames: [],
    })
  })
})
