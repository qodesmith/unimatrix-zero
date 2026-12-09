import {describe, expect, it} from 'vitest'

import {findMatches, parseQuery} from './main'

function marked(text: string, query: string) {
  const parsed = parseQuery(query)

  if (!parsed) throw new Error('no query')

  return findMatches(text, parsed).map(({start, end}) => text.slice(start, end))
}

describe('parseQuery', () => {
  it('matches each word from the start of a word once the query has 3 characters', () => {
    expect(parseQuery('pgbounc front')).toEqual({
      mode: 'prefix',
      terms: ['pgbounc', 'front'],
    })
  })

  it('scans anywhere for a query under 3 characters', () => {
    expect(parseQuery(' ab ')?.mode).toBe('anywhere')
    expect(parseQuery('abc')?.mode).toBe('prefix')
  })

  it('scans anywhere for Chinese or Japanese', () => {
    expect(parseQuery('全文搜索')?.mode).toBe('anywhere')
    expect(parseQuery('ラーメン屋')?.mode).toBe('anywhere')
  })

  it('splits words at punctuation, as the index does', () => {
    expect(parseQuery('node:sqlite')?.terms).toEqual(['node', 'sqlite'])
  })

  it('finds nothing to search in blank or punctuation-only text', () => {
    expect(parseQuery('   ')).toBeNull()
    expect(parseQuery('!!!')).toBeNull()
  })
})

describe('findMatches', () => {
  it('marks words that start with a typed word, ignoring case and accents', () => {
    expect(
      marked(
        'We put PgBouncer in front of the Café, a résumé',
        'pgbounc cafe resume'
      )
    ).toEqual(['PgBounc', 'Café', 'résumé'])
  })

  it('leaves the middle of a word unmarked', () => {
    expect(marked('useEffect and effects', 'effect')).toEqual(['effect'])
  })

  it('keeps a decomposed accent inside the mark', () => {
    expect(marked('café au lait', 'cafe')).toEqual(['café'])
  })

  it('marks anywhere for a short or Chinese query', () => {
    expect(marked('useEffect', 'ff')).toEqual(['ff'])
    expect(marked('我们使用全文搜索来查找', '搜索')).toEqual(['搜索'])
  })

  it('marks Japanese with voiced kana', () => {
    expect(marked('データベースのガイド', 'ガイド')).toEqual(['ガイド'])
  })

  it('marks only what the scan matches as typed', () => {
    expect(marked('はしとばし', 'はし')).toEqual(['はし'])
    expect(marked('Écoles écoles', 'éc')).toEqual(['éc'])
  })

  it('merges overlapping marks', () => {
    expect(marked('postgres', 'post postg')).toEqual(['postg'])
  })
})
