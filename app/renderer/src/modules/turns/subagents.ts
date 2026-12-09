import type {ReplyPart, Subagent} from '@uz/contract/turns'

/**
 * Codex keeps the task unreadable, so its Subagents go by their place in the
 * Reply.
 */
function nameOf(subagent: Subagent, at: number) {
  return subagent.task ?? `Subagent ${at + 1}`
}

export function subagentName(subagents: Subagent[], id: string) {
  const at = subagents.findIndex(subagent => subagent.id === id)
  const found = subagents[at]

  return found ? nameOf(found, at) : null
}

export interface SubagentRow {
  subagent: Subagent
  name: string
  /** The Subagents it started. */
  rows: SubagentRow[]
}

export function subagentRows(subagents: Subagent[]): SubagentRow[] {
  const ids = new Set(subagents.map(({id}) => id))

  function under(parentId: string | null): SubagentRow[] {
    return subagents.flatMap((subagent, at) => {
      const parent =
        subagent.parentId !== null && ids.has(subagent.parentId)
          ? subagent.parentId
          : null

      return parent === parentId
        ? [{subagent, name: nameOf(subagent, at), rows: under(subagent.id)}]
        : []
    })
  }

  return under(null)
}

export interface SubagentsPlace {
  /** The content index the block goes before; the content's length puts it last. */
  at: number
  hidden: ReadonlySet<number>
}

/** Codex starts Subagents with no call in the content, so its block goes last. */
export function subagentsPlace(
  content: ReplyPart[],
  subagents: Subagent[]
): SubagentsPlace | null {
  if (subagents.length === 0) return null

  const starting = new Set(subagents.map(({toolCallId}) => toolCallId))

  const hidden = new Set(
    content.flatMap((part, index) =>
      part.type === 'tool-call' && starting.has(part.toolCallId) ? [index] : []
    )
  )

  const [first = content.length] = hidden

  return {at: first, hidden}
}
