import type {ReplyPart} from '@uz/contract/turns'

/** A failed edit changed nothing; one cut off may have. */
export function notVersionedPaths(part: ReplyPart): string[] {
  if (part.type !== 'tool-call' || part.result?.isError) return []

  return part.notVersioned ?? []
}
