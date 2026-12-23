import type {ReplyPart} from '@uz/contract/turns'

export function notVersionedPaths(part: ReplyPart) {
  if (part.type !== 'tool-call' || part.result?.isError) return []

  return part.notVersionedPaths ?? []
}
