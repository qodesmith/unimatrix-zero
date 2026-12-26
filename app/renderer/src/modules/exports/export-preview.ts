const PREVIEW_CHARACTERS = 50_000

/** The part of a long Export that is drawn, up to its last whole line. */
export function previewOf(markdown: string) {
  if (markdown.length <= PREVIEW_CHARACTERS) return markdown

  const line = markdown.lastIndexOf('\n', PREVIEW_CHARACTERS)

  return markdown.slice(0, line > 0 ? line : PREVIEW_CHARACTERS)
}
