import {describe, expect, it} from 'vitest'

import {formatSize} from './main'

describe('formatSize', () => {
  it('says a value of 10 or more as a whole number', () => {
    expect(formatSize(19_293_799)).toBe('18 MiB')
  })
})
