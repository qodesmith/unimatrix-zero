import type {Database} from '#modules/database/main'
import type {
  ParsedQuery,
  SearchFilters,
  SearchHit,
  SearchMatch,
  SearchTreesCommand,
} from '@uz/contract/search'
import type {SQL} from 'drizzle-orm'

import {ProviderIdSchema} from '@uz/contract/providers'
import {findMatches, parseQuery} from '@uz/contract/search'
import {sql} from 'drizzle-orm'
import {z} from 'zod'

import {DAY_MS, ranked} from './ranking'
import {snippetOf} from './snippet'

const MAX_HITS = 50

const MATCHES_PER_HIT = 30

/** A Tree's Turns as they were written, each Prompt before its Reply. */
const TREE_ORDER = sql.raw(
  'coalesce(p.created_at, r.created_at), coalesce(d.prompt_id, r.prompt_id), d.kind'
)

export type SearchRequest = Omit<z.infer<typeof SearchTreesCommand>, 'type'>

/** Each typed word quoted, so FTS5 never reads it as its own syntax. */
function ftsQuery({terms}: ParsedQuery) {
  return terms.map(term => `"${term.replaceAll('"', '""')}"*`).join(' ')
}

function likePattern(term: string) {
  return `%${term.replaceAll(/[%\\_]/gu, '\\$&')}%`
}

/** Every word of the query in one doc: the title, or one Turn. */
function everyWordInOneDoc(query: ParsedQuery): SQL {
  if (query.mode === 'prefix') {
    return sql`d.rowid IN (SELECT rowid FROM search_fts WHERE search_fts MATCH ${ftsQuery(query)})`
  }

  return sql.join(
    query.terms.map(
      term =>
        sql`(d.body || char(10) || d.names) LIKE ${likePattern(term)} ESCAPE '\\'`
    ),
    sql` AND `
  )
}

const CountRowSchema = z.object({
  tree_id: z.string(),
  title: z.number(),
  turns: z.number(),
})

function matchCountsByTree(db: Database, where: SQL, titlesOnly: boolean) {
  const kinds = titlesOnly ? sql`AND d.kind = 'title'` : sql``

  return db
    .all(
      sql`SELECT d.tree_id, max(d.kind = 'title') AS title, sum(d.kind <> 'title') AS turns
        FROM search_docs d WHERE ${where} ${kinds} GROUP BY d.tree_id`
    )
    .map(row => CountRowSchema.parse(row))
}

const TreeRowSchema = z.object({
  id: z.string(),
  collection_id: z.string().nullable(),
  created_at: z.number(),
  last_active_at: z.number(),
  providers: z.string(),
})

const ProvidersSchema = z.array(ProviderIdSchema)

function treeDetails(db: Database, ids: string[]) {
  return db
    .all(
      sql`SELECT t.id, t.collection_id, t.created_at,
          coalesce((SELECT max(p.created_at) FROM prompts p WHERE p.tree_id = t.id), t.created_at) AS last_active_at,
          (SELECT json_group_array(provider) FROM (
            SELECT DISTINCT r.provider FROM replies r WHERE r.tree_id = t.id ORDER BY r.provider
          )) AS providers
        FROM trees t WHERE t.id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`
    )
    .map(row => {
      const parsed = TreeRowSchema.parse(row)

      return {
        treeId: parsed.id,
        collectionId: parsed.collection_id,
        createdAt: new Date(parsed.created_at),
        lastActiveAt: new Date(parsed.last_active_at),
        providers: ProvidersSchema.parse(JSON.parse(parsed.providers)),
      }
    })
}

type TreeDetails = ReturnType<typeof treeDetails>[number]

const DAYS_BACK = {week: 7, month: 30} as const

/** Today starts at local midnight. */
function activeSince(date: SearchFilters['date'], now: Date): Date | null {
  if (date === 'any') return null

  if (date === 'today') {
    const midnight = new Date(now)
    midnight.setHours(0, 0, 0, 0)

    return midnight
  }

  return new Date(now.getTime() - DAYS_BACK[date] * DAY_MS)
}

function passesFilters(filters: SearchFilters, now: Date) {
  const since = activeSince(filters.date, now)

  return (tree: TreeDetails) =>
    (filters.collection === 'any' ||
      tree.collectionId ===
        (filters.collection === 'none' ? null : filters.collection)) &&
    (filters.provider === null || tree.providers.includes(filters.provider)) &&
    (since === null || tree.lastActiveAt >= since)
}

const MatchRowSchema = z.object({
  tree_id: z.string(),
  prompt_id: z.string(),
  reply_id: z.string().nullable(),
  provider: ProviderIdSchema.nullable(),
  model: z.string().nullable(),
  body: z.string(),
  names: z.string(),
  listed: z.number(),
  first_reply: z.number(),
})

function matchRows(db: Database, where: SQL, treeIds: string[]) {
  return db
    .all(
      sql`SELECT tree_id, prompt_id, reply_id, provider, model, body, names,
          n <= ${MATCHES_PER_HIT} AS listed, kind = 'reply' AND nth_of_kind = 1 AS first_reply
        FROM (
          SELECT d.tree_id, coalesce(d.prompt_id, r.prompt_id) AS prompt_id, d.reply_id,
            r.provider, r.model, d.body, d.names, d.kind,
            row_number() OVER (PARTITION BY d.tree_id ORDER BY ${TREE_ORDER}) AS n,
            row_number() OVER (PARTITION BY d.tree_id, d.kind ORDER BY ${TREE_ORDER}) AS nth_of_kind
          FROM search_docs d
          LEFT JOIN prompts p ON p.id = d.prompt_id
          LEFT JOIN replies r ON r.id = d.reply_id
          WHERE ${where} AND d.kind <> 'title'
            AND d.tree_id IN (SELECT value FROM json_each(${JSON.stringify(treeIds)}))
        ) WHERE n <= ${MATCHES_PER_HIT} OR (kind = 'reply' AND nth_of_kind = 1)
        ORDER BY tree_id, n`
    )
    .map(row => MatchRowSchema.parse(row))
}

function toMatch(
  row: z.infer<typeof MatchRowSchema>,
  query: ParsedQuery
): SearchMatch {
  const inBody = findMatches(row.body, query)
  const inNames = inBody.length === 0 ? findMatches(row.names, query) : []
  const inAttachmentName = inNames.length > 0

  return {
    promptId: row.prompt_id,
    replyId: row.reply_id,
    provider: row.provider,
    model: row.model,
    snippet: inAttachmentName
      ? snippetOf(row.names, inNames)
      : snippetOf(row.body, inBody),
    inAttachmentName,
  }
}

/** The Trees whose title or one of whose Turns holds every typed word. */
export function searchTrees(
  db: Database,
  {query: typed, filters, sort}: SearchRequest,
  now: Date
): SearchHit[] {
  const query = parseQuery(typed)

  if (!query) return []

  const where = everyWordInOneDoc(query)
  const counted = matchCountsByTree(db, where, filters.titlesOnly)

  const details = new Map(
    treeDetails(
      db,
      counted.map(row => row.tree_id)
    ).map(tree => [tree.treeId, tree])
  )

  const passes = passesFilters(filters, now)

  const top = ranked(
    counted.flatMap(row => {
      const tree = details.get(row.tree_id)

      return tree && passes(tree)
        ? [{...tree, titleMatch: row.title === 1, matchCount: row.turns}]
        : []
    }),
    sort,
    now
  ).slice(0, MAX_HITS)

  const matches = Map.groupBy(
    filters.titlesOnly
      ? []
      : matchRows(
          db,
          where,
          top.map(tree => tree.treeId)
        ),
    row => row.tree_id
  )

  return top.map(tree => {
    const rows = matches.get(tree.treeId) ?? []
    const best = rows.find(row => row.first_reply === 1) ?? rows[0]

    return {
      treeId: tree.treeId,
      titleMatch: tree.titleMatch,
      providers: tree.providers,
      matchCount: tree.matchCount,
      best: best ? toMatch(best, query) : null,
      matches: rows.flatMap(row =>
        row.listed === 1 ? [toMatch(row, query)] : []
      ),
    }
  })
}
