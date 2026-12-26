import type {Prompt} from '@uz/contract/turns'

const TITLE_CHARACTERS_MAX = 32

export function treeSummaryTitle(treeName: string) {
  return `Summary of “${treeName}”`
}

function shortened(line: string) {
  let characters = 0

  // One at a time, since the line can be a whole pasted file.
  for (const {index} of new Intl.Segmenter().segment(line)) {
    if (characters === TITLE_CHARACTERS_MAX) {
      return `${line.slice(0, index).trimEnd()}…`
    }

    characters++
  }

  return line
}

export function threadSummaryTitle(
  prompt: Pick<Prompt, 'text' | 'attachments'> | undefined
) {
  const [firstLine = ''] = (prompt?.text ?? '').trim().split('\n')
  const words = firstLine || prompt?.attachments[0]?.name

  return words
    ? `Summary up to “${shortened(words)}”`
    : 'Summary up to the chosen Reply'
}
