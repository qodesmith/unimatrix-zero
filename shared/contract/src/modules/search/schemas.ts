import {ProviderIdSchema} from '#modules/providers/main'
import {z} from 'zod'

export const SEARCH_QUERY_MAX_LENGTH = 500

export const SearchFiltersSchema = z.strictObject({
  titlesOnly: z.boolean(),
  /** `any`, `none` for the top level, or one Collection's id. */
  collection: z.union([z.literal('any'), z.literal('none'), z.uuid()]),
  /** Trees that used this Provider; null for any. */
  provider: ProviderIdSchema.nullable(),
  /** Trees active today, in the past 7 days or in the past 30. */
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
  /** Null when the match is the Prompt. */
  replyId: z.uuid().nullable(),
  /** The Reply's; null for a Prompt. */
  provider: ProviderIdSchema.nullable(),
  model: z.string().nullable(),
  /** One line around the first match. */
  snippet: MarkedTextSchema,
  /** The words matched an attachment's name, which `snippet` holds. */
  inAttachmentName: z.boolean(),
})

export type SearchMatch = z.infer<typeof SearchMatchSchema>

export const SearchHitSchema = z.strictObject({
  treeId: z.uuid(),
  titleMatch: z.boolean(),
  /** The Providers its Replies came from. */
  providers: z.array(ProviderIdSchema),
  /** Every matching Turn, which `matches` may hold only the first of. */
  matchCount: z.number().int().nonnegative(),
  /** The first matching Reply, else the first match; null for a title alone. */
  best: SearchMatchSchema.nullable(),
  /** In the Tree's order. */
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
