const PREVIEW_CHARACTERS = 50_000

/**
 * Ends at a line break only in the limit's second half, so one long line can't
 * empty the preview.
 */
export function previewOf(markdown: string) {
  if (markdown.length <= PREVIEW_CHARACTERS) return markdown

  const line = markdown.lastIndexOf('\n', PREVIEW_CHARACTERS)

  if (line >= PREVIEW_CHARACTERS / 2) return markdown.slice(0, line)

  // Leaves out a character the limit cut in two.
  return markdown.slice(0, PREVIEW_CHARACTERS).replace(/[\uD800-\uDBFF]$/u, '')
}
