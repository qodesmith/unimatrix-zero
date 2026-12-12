export const RE_READ_NOTE_FROM = 20_000

export function reReadNoteText(cause: string, tokens: number) {
  if (tokens < RE_READ_NOTE_FROM) return null

  const thousands = Math.round(tokens / 1000)

  return `${cause} will re-read ~${thousands}k tokens of this conversation (uses more of your limit).`
}
