const TITLE_WORDS_MAX = 32

export function treeSummaryTitle(treeName: string) {
  return `Summary of “${treeName}”`
}

export function threadSummaryTitle(promptText: string) {
  const [firstLine = ''] = promptText.trim().split('\n')

  const characters = Array.from(
    new Intl.Segmenter().segment(firstLine),
    ({segment}) => segment
  )

  const words =
    characters.length > TITLE_WORDS_MAX
      ? `${characters.slice(0, TITLE_WORDS_MAX).join('').trimEnd()}…`
      : firstLine

  return `Summary up to “${words}”`
}
