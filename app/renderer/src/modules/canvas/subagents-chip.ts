import type {ReplyStatus, Subagent} from '@uz/contract/turns'

export function subagentsChipLabel(subagents: Subagent[], status: ReplyStatus) {
  const {length} = subagents

  if (length === 0) return null

  const count = `${length} ${length === 1 ? 'subagent' : 'subagents'}`

  if (status !== 'streaming') return count

  const running = subagents.filter(({status: one}) => one === 'running').length

  return `${count} · ${running} running`
}
