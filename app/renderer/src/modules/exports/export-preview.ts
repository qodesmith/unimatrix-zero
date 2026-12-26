const PREVIEW_CHARACTERS = 50_000

export function previewOf(markdown: string) {
  if (markdown.length <= PREVIEW_CHARACTERS) return markdown

  const line = markdown.lastIndexOf('\n', PREVIEW_CHARACTERS)

  if (line >= PREVIEW_CHARACTERS / 2) return markdown.slice(0, line)

  return markdown.slice(0, PREVIEW_CHARACTERS).replace(/[\uD800-\uDBFF]$/u, '')
}
