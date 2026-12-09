export type {MatchRange, ParsedQuery} from './match'

export type {
  MarkedText,
  SearchFilters,
  SearchHit,
  SearchMatch,
  SearchSort,
} from './schemas'

export {findMatches, parseQuery} from './match'

export {
  MarkedTextSchema,
  NO_SEARCH_FILTERS,
  SEARCH_QUERY_MAX_LENGTH,
  SearchFiltersSchema,
  SearchHitSchema,
  SearchMatchSchema,
  SearchSortSchema,
  SearchTreesCommand,
  SearchTreesResult,
} from './schemas'
