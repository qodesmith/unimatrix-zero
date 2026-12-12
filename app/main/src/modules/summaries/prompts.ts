import type {PlannedPart} from './plan'
import type {SummaryKind} from '@uz/contract/summaries'

const WHAT: Record<SummaryKind, string> = {
  thread: 'conversation',
  tree: 'conversation Tree',
}

/** What a single part, or a fork of the Reply's session, is asked. */
export function wholePrompt(part: PlannedPart, summaryPrompt: string) {
  if (part.fork) return summaryPrompt

  return `<conversation>\n${part.text}\n</conversation>\n\n${summaryPrompt}`
}

export function partPrompt(
  kind: SummaryKind,
  part: PlannedPart,
  parentSummary: string | null
) {
  return [
    `This is one part of a longer ${WHAT[kind]}, which is being summarized one part at a time.`,
    ...(part.branch === null ? [] : [`This part is in Branch ${part.branch}.`]),
    ...(parentSummary === null
      ? []
      : [
          'Here is the summary of the part that comes before it, for context only: don’t summarize it again.',
          `<earlier_summary>\n${parentSummary}\n</earlier_summary>`,
        ]),
    `<conversation_part>\n${part.text}\n</conversation_part>`,
    [
      'Summarize only this part.',
      'Keep what a summary of the whole will need: what the user asked for, what was decided or found, what was made or changed, and what is still open.',
      ...(kind === 'tree'
        ? ['Name each Branch the way the outline does, such as “Branch 1.2”.']
        : []),
      'Answer with the summary alone, in plain Markdown.',
    ].join(' '),
  ].join('\n\n')
}

/** The part summaries in Tree order, then the user's Summary prompt. */
export function combiningPrompt(
  kind: SummaryKind,
  parts: PlannedPart[],
  summaries: string[],
  summaryPrompt: string
) {
  const read = parts.map((part, at) => {
    const branch = part.branch === null ? '' : ` branch="${part.branch}"`

    return `<part number="${at + 1}"${branch}>\n${summaries[at] ?? ''}\n</part>`
  })

  return [
    `Below are summaries of every part of one ${WHAT[kind]}, in order. Together they cover all of it: treat them as the ${WHAT[kind]} itself.`,
    ...read,
    summaryPrompt,
  ].join('\n\n')
}
