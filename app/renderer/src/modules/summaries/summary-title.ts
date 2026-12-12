const TITLE_CHARACTERS_MAX = 32

export function treeSummaryTitle(treeName: string) {
  return `Summary of “${treeName}”`
}

export function threadSummaryTitle(promptText: string) {
  const [firstLine = ''] = promptText.trim().split('\n')

  const characters = Array.from(
    new Intl.Segmenter().segment(firstLine),
    ({segment}) => segment
  )

  const shortened =
    characters.length > TITLE_CHARACTERS_MAX
      ? `${characters.slice(0, TITLE_CHARACTERS_MAX).join('').trimEnd()}…`
      : firstLine

  return `Summary up to “${shortened}”`
}
