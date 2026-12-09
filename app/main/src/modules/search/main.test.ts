import type {Database} from '#modules/database/main'
import type {ProviderId} from '@uz/contract/providers'
import type {SearchFilters, SearchSort} from '@uz/contract/search'

import {openDatabase, schema} from '#modules/database/main'
import {NO_SEARCH_FILTERS} from '@uz/contract/search'
import path from 'node:path'
import {beforeEach, describe, expect, it} from 'vitest'

import {createSearch, indexPrompt, indexReply, indexTitle} from './main'

const NOW = new Date('2026-12-08T15:00:00Z')

const DAY = 24 * 60 * 60 * 1000

let db: Database

beforeEach(() => {
  db = openDatabase({
    file: ':memory:',
    migrationsFolder: path.resolve(import.meta.dirname, '../../../drizzle'),
  })
})

function daysAgo(days: number) {
  return new Date(NOW.getTime() - days * DAY)
}

function addTree({
  title = null,
  createdDaysAgo = 30,
  collectionId = null,
}: {
  title?: string | null
  createdDaysAgo?: number
  collectionId?: string | null
} = {}) {
  const systemPrompt = db
    .insert(schema.systemPrompts)
    .values({hash: crypto.randomUUID(), text: ''})
    .returning()
    .get()

  const tree = db
    .insert(schema.trees)
    .values({
      systemPromptId: systemPrompt.id,
      title,
      collectionId,
      createdAt: daysAgo(createdDaysAgo),
    })
    .returning()
    .get()

  indexTitle(db, tree.id)

  return {tree, systemPromptId: systemPrompt.id}
}

interface ExchangeOptions {
  prompt: string
  reply?: string
  daysAgo?: number
  status?: 'complete' | 'failed' | 'streaming'
  provider?: ProviderId
  attachmentName?: string
  parentReplyId?: string | null
}

function addExchange(
  {tree, systemPromptId}: ReturnType<typeof addTree>,
  {
    prompt: text,
    reply = '',
    daysAgo: age = 10,
    status = 'complete',
    provider = 'claude',
    attachmentName,
    parentReplyId = null,
  }: ExchangeOptions
) {
  const prompt = db
    .insert(schema.prompts)
    .values({treeId: tree.id, parentReplyId, text, createdAt: daysAgo(age)})
    .returning()
    .get()

  if (attachmentName) {
    const attachment = db
      .insert(schema.attachments)
      .values({name: attachmentName, mediaType: 'text/plain', size: 1})
      .returning()
      .get()

    db.insert(schema.promptAttachments)
      .values({promptId: prompt.id, attachmentId: attachment.id, position: 0})
      .run()
  }

  indexPrompt(db, prompt.id)

  const row = db
    .insert(schema.replies)
    .values({
      treeId: tree.id,
      promptId: prompt.id,
      provider,
      model: `${provider}-model`,
      status,
      content: [
        {type: 'text', text: reply},
        {
          type: 'tool-call',
          toolCallId: 'call-1',
          toolName: 'Bash',
          args: 'grep toolword',
          result: {content: 'toolword output', isError: false},
        },
      ],
      systemPromptId,
      createdAt: daysAgo(age),
    })
    .returning()
    .get()

  indexReply(db, row.id)

  return {promptId: prompt.id, replyId: row.id}
}

function search(
  query: string,
  filters: Partial<SearchFilters> = {},
  sort: SearchSort = 'best'
) {
  return createSearch(db).trees(
    {query, filters: {...NO_SEARCH_FILTERS, ...filters}, sort},
    NOW
  )
}

function treeIds(
  query: string,
  ...rest: [Partial<SearchFilters>?, SearchSort?]
) {
  return search(query, ...rest).map(hit => hit.treeId)
}

describe('ranking', () => {
  it('puts a title match first, then more matching Turns, then recent activity', () => {
    const oneOld = addTree()
    addExchange(oneOld, {prompt: 'about postgres', daysAgo: 20})
    const oneRecent = addTree()
    addExchange(oneRecent, {prompt: 'about postgres', daysAgo: 1})
    const three = addTree()
    addExchange(three, {
      prompt: 'postgres',
      reply: 'postgres pools',
      daysAgo: 20,
    })
    addExchange(three, {prompt: 'more postgres', daysAgo: 20})
    const titled = addTree({title: 'Postgres notes'})
    addExchange(titled, {prompt: 'unrelated', daysAgo: 40})

    expect(treeIds('postgres')).toEqual([
      titled.tree.id,
      three.tree.id,
      oneRecent.tree.id,
      oneOld.tree.id,
    ])
  })
})

describe('the nudge for recent activity', () => {
  it('lifts a Tree active yesterday over one with a match more from months ago, but not over one with twice its matches', () => {
    const forgotten = addTree()
    const yesterday = addTree()
    const busier = addTree()

    for (const n of [1, 2, 3, 4, 5]) {
      addExchange(forgotten, {prompt: `kafka ${n}`, daysAgo: 200})
    }

    for (const n of [1, 2, 3, 4]) {
      addExchange(yesterday, {prompt: `kafka ${n}`, daysAgo: 1})
    }

    for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) {
      addExchange(busier, {prompt: `kafka ${n}`, daysAgo: 200})
    }

    expect(treeIds('kafka')).toEqual([
      busier.tree.id,
      yesterday.tree.id,
      forgotten.tree.id,
    ])
  })
})

describe('matching', () => {
  it('needs every word in the same Turn or in the title', () => {
    const split = addTree({title: 'Alpha'})
    addExchange(split, {prompt: 'alpha here', reply: 'beta there'})
    const together = addTree()
    addExchange(together, {prompt: 'nothing', reply: 'alphabet and betamax'})

    expect(treeIds('alpha beta')).toEqual([together.tree.id])
  })

  it('leaves out tool calls and their output, and the text of a failed or streaming Reply', () => {
    const tree = addTree()
    addExchange(tree, {prompt: 'one', reply: 'shown', status: 'failed'})
    addExchange(tree, {prompt: 'two', reply: 'shown', status: 'streaming'})

    expect(treeIds('toolword')).toEqual([])
    expect(treeIds('shown')).toEqual([])
  })

  it('scans anywhere for a query under 3 characters, or in Chinese or Japanese, still in one Turn', () => {
    const tree = addTree()
    addExchange(tree, {
      prompt: 'useEffect cleanup',
      reply: '我们使用全文搜索来查找',
    })

    expect(search('ff')).toMatchObject([
      {treeId: tree.tree.id, best: {replyId: null}},
    ])
    expect(search('ff 搜索')).toEqual([])
    expect(search('搜索')[0]?.best?.snippet).toEqual([
      {text: '我们使用全文', marked: false},
      {text: '搜索', marked: true},
      {text: '来查找', marked: false},
    ])
  })

  it('finds and marks Japanese with voiced kana in a plain scan', () => {
    const tree = addTree()
    addExchange(tree, {prompt: 'guide', reply: 'データベースのガイド'})

    expect(search('ガイド')[0]?.best?.snippet).toEqual([
      {text: 'データベースの', marked: false},
      {text: 'ガイド', marked: true},
    ])
  })

  it('finds a Prompt by its attachment name, and says so', () => {
    const tree = addTree()
    addExchange(tree, {
      prompt: 'see this',
      attachmentName: 'quarterly-report.pdf',
    })

    expect(search('quarterly')[0]?.best).toMatchObject({
      inAttachmentName: true,
      snippet: [
        {text: 'quarterly', marked: true},
        {text: '-report.pdf', marked: false},
      ],
    })
  })
})

describe('a hit', () => {
  it('shows the first matching Reply, and every matching Turn in the Tree’s order', () => {
    const tree = addTree()

    const first = addExchange(tree, {
      prompt: 'kafka first',
      reply: 'no',
      daysAgo: 3,
    })

    const second = addExchange(tree, {
      prompt: 'then',
      reply: 'Kafka partitions',
      provider: 'chatgpt',
      daysAgo: 2,
      parentReplyId: first.replyId,
    })

    const [hit] = search('kafka')

    expect(hit?.best).toEqual({
      promptId: second.promptId,
      replyId: second.replyId,
      provider: 'chatgpt',
      model: 'chatgpt-model',
      snippet: [
        {text: 'Kafka', marked: true},
        {text: ' partitions', marked: false},
      ],
      inAttachmentName: false,
    })
    expect(hit?.matches.map(match => match.replyId)).toEqual([
      null,
      second.replyId,
    ])
    expect(hit?.matchCount).toBe(2)
    expect(hit?.providers).toEqual(['chatgpt', 'claude'])
  })

  it('lists the first 30 matching Turns, and still shows a matching Reply further down', () => {
    const tree = addTree()

    for (let n = 1; n <= 31; n += 1) {
      addExchange(tree, {prompt: `kafka ${n}`, reply: 'no', daysAgo: 40 - n})
    }

    const late = addExchange(tree, {prompt: 'p', reply: 'kafka', daysAgo: 1})

    const [hit] = search('kafka')

    expect(hit?.matchCount).toBe(32)
    expect(hit?.matches).toHaveLength(30)
    expect(hit?.best?.replyId).toBe(late.replyId)
  })

  it('shows a Reply’s bold and code without their Markdown marks', () => {
    const tree = addTree()
    addExchange(tree, {prompt: 'p', reply: 'Here is a **canned** `reply`'})

    expect(search('canned')[0]?.best?.snippet).toEqual([
      {text: 'Here is a ', marked: false},
      {text: 'canned', marked: true},
      {text: ' reply', marked: false},
    ])
  })

  it('cuts a long Turn to a line around its first match', () => {
    const tree = addTree()
    addExchange(tree, {
      prompt: `${'filler '.repeat(30)}needle in the middle ${'tail '.repeat(60)}`,
    })

    const snippet = search('needle')[0]?.best?.snippet ?? []
    const line = snippet.map(part => part.text).join('')

    expect(line.startsWith('…filler')).toBe(true)
    expect(line.endsWith('tail…')).toBe(true)
    expect(snippet.find(part => part.marked)?.text).toBe('needle')
  })
})

describe('filters and sort', () => {
  it('keeps only title matches with Titles only', () => {
    const titled = addTree({title: 'Rust notes'})
    const body = addTree()
    addExchange(body, {prompt: 'rust'})

    expect(treeIds('rust', {titlesOnly: true})).toEqual([titled.tree.id])
  })

  it('keeps Trees by Collection, Provider and last activity', () => {
    const collection = db
      .insert(schema.collections)
      .values({name: 'Work'})
      .returning()
      .get()

    const inWork = addTree({collectionId: collection.id})
    addExchange(inWork, {prompt: 'deploy', daysAgo: 20, provider: 'chatgpt'})
    const topLevel = addTree()
    addExchange(topLevel, {prompt: 'deploy', daysAgo: 3})

    expect(treeIds('deploy', {collection: collection.id})).toEqual([
      inWork.tree.id,
    ])
    expect(treeIds('deploy', {collection: 'none'})).toEqual([topLevel.tree.id])
    expect(treeIds('deploy', {provider: 'chatgpt'})).toEqual([inWork.tree.id])
    expect(treeIds('deploy', {date: 'week'})).toEqual([topLevel.tree.id])
    expect(treeIds('deploy', {date: 'month'})).toHaveLength(2)
  })

  it('sorts by last activity or by date created', () => {
    const olderButActive = addTree({createdDaysAgo: 90})
    addExchange(olderButActive, {prompt: 'deploy', daysAgo: 1})
    const newer = addTree({createdDaysAgo: 10})
    addExchange(newer, {prompt: 'deploy', daysAgo: 5})

    expect(treeIds('deploy', {}, 'last-active')).toEqual([
      olderButActive.tree.id,
      newer.tree.id,
    ])
    expect(treeIds('deploy', {}, 'created')).toEqual([
      newer.tree.id,
      olderButActive.tree.id,
    ])
  })
})

describe('keeping the index in step', () => {
  it('follows a renamed title, and drops a Reply that runs again', () => {
    const tree = addTree({title: 'Old name'})
    const {replyId} = addExchange(tree, {prompt: 'p', reply: 'answer text'})

    db.update(schema.trees).set({title: 'New name'}).run()
    indexTitle(db, tree.tree.id)
    db.update(schema.replies).set({status: 'streaming', content: []}).run()
    indexReply(db, replyId)

    expect(treeIds('old')).toEqual([])
    expect(treeIds('new')).toEqual([tree.tree.id])
    expect(treeIds('answer')).toEqual([])
  })

  it('drops a deleted Tree’s title and Turns', () => {
    const tree = addTree({title: 'Gone soon'})
    addExchange(tree, {prompt: 'ephemeral'})

    db.delete(schema.trees).run()

    expect(treeIds('ephemeral')).toEqual([])
    expect(treeIds('gone')).toEqual([])
  })
})
