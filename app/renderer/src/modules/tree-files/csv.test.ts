import {expect, it} from 'vitest'

import {csvCut, delimiterOf, parseDelimited} from './csv'

it.each([
  ['doubled quotes as one', '"say ""hi""",x', [['say "hi"', 'x']]],
  [
    'CRLF between records',
    'a,b\r\nc,d\r\n',
    [
      ['a', 'b'],
      ['c', 'd'],
    ],
  ],
  [
    'empty fields',
    'a,,b\n,',
    [
      ['a', '', 'b'],
      ['', ''],
    ],
  ],
  [
    'the rest of a quote never closed',
    'a,"open\nstill',
    [['a', 'open\nstill']],
  ],
])('reads %s', (_, text, rows) => {
  expect(parseDelimited(text, ',')).toEqual(rows)
})

it('splits a TSV by tabs and leaves its commas in the fields', () => {
  expect(parseDelimited('a,1\tb\n"c\td"\te', '\t')).toEqual([
    ['a,1', 'b'],
    ['c\td', 'e'],
  ])
})

it('reads a file named .tsv by tabs', () => {
  expect(parseDelimited('a,1\tb\n', delimiterOf('cols.tsv'))).toEqual([
    ['a,1', 'b'],
  ])
})

it('says how much of a long or wide CSV it shows', () => {
  expect(csvCut(500, 50)).toBeNull()
  expect(csvCut(501, 50)).toBe('Showing the first 500 rows of 501.')
  expect(csvCut(900, 51)).toBe(
    'Showing the first 500 rows of 900 and the first 50 columns of 51.'
  )
})
