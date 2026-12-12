import type {Prompt} from '@uz/contract/turns'

const TITLE_CHARACTERS_MAX = 32

export function treeSummaryTitle(treeName: string) {
  return `Summary of “${treeName}”`
}

function shortened(line: string) {
  const characters = Array.from(
    new Intl.Segmenter().segment(line),
    ({segment}) => segment
  )

  return characters.length > TITLE_CHARACTERS_MAX
    ? `${characters.slice(0, TITLE_CHARACTERS_MAX).join('').trimEnd()}…`
    : line
}

/** A Prompt sent with attachments alone is named by its first attachment. */
export function threadSummaryTitle(
  prompt: Pick<Prompt, 'text' | 'attachments'> | undefined
) {
  const [firstLine = ''] = (prompt?.text ?? '').trim().split('\n')
  const words = firstLine || prompt?.attachments[0]?.name

  return words
    ? `Summary up to “${shortened(words)}”`
    : 'Summary up to the chosen Reply'
}
