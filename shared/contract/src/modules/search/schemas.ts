import {ProviderIdSchema} from '#modules/providers/main'
import {z} from 'zod'

export const SEARCH_QUERY_MAX_LENGTH = 500

export const SearchFiltersSchema = z.strictObject({
  titlesOnly: z.boolean(),
  collection: z.union([z.literal('any'), z.literal('none'), z.uuid()]),
  provider: ProviderIdSchema.nullable(),
  date: z.enum(['any', 'today', 'week', 'month']),
})

export type SearchFilters = z.infer<typeof SearchFiltersSchema>

export const NO_SEARCH_FILTERS: SearchFilters = {
  titlesOnly: false,
  collection: 'any',
  provider: null,
  date: 'any',
}

export const SearchSortSchema = z.enum(['best', 'last-active', 'created'])

export type SearchSort = z.infer<typeof SearchSortSchema>

export const MarkedTextSchema = z.array(
  z.strictObject({text: z.string(), marked: z.boolean()})
)

export type MarkedText = z.infer<typeof MarkedTextSchema>

export const SearchMatchSchema = z.strictObject({
  promptId: z.uuid(),
  replyId: z.uuid().nullable(),
  provider: ProviderIdSchema.nullable(),
  model: z.string().nullable(),
  snippet: MarkedTextSchema,
  inAttachmentName: z.boolean(),
})

export type SearchMatch = z.infer<typeof SearchMatchSchema>

export const SearchHitSchema = z.strictObject({
  treeId: z.uuid(),
  titleMatch: z.boolean(),
  providers: z.array(ProviderIdSchema),
  matchCount: z.number().int().nonnegative(),
  best: SearchMatchSchema.nullable(),
  matches: z.array(SearchMatchSchema),
})

export type SearchHit = z.infer<typeof SearchHitSchema>

export const SearchTreesCommand = z.strictObject({
  type: z.literal('search.trees'),
  query: z.string().max(SEARCH_QUERY_MAX_LENGTH),
  filters: SearchFiltersSchema,
  sort: SearchSortSchema,
})

export const SearchTreesResult = z.strictObject({
  hits: z.array(SearchHitSchema),
})
