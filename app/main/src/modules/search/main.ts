import type {Database} from '#modules/database/main'
import type {SearchRequest} from './query'

import {searchTrees} from './query'

export type {Writer} from './indexing'

export type {SearchRequest} from './query'

export {indexPrompt, indexReply, indexTitle} from './indexing'

export {searchTrees} from './query'

export type Search = ReturnType<typeof createSearch>

export function createSearch(db: Database) {
  return {
    trees: (request: SearchRequest, now: Date) => searchTrees(db, request, now),
  }
}
