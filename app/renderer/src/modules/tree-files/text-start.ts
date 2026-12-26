export interface TextStart {
  text: string
  shownSize: number
}

/**
 * Ends at a line break only in the limit's second half, so one long line can't
 * empty the preview.
 */
export function textStart(bytes: Uint8Array, limit: number): TextStart {
  const line = bytes.lastIndexOf(0x0a, limit)
  const shown = bytes.subarray(0, line >= limit / 2 ? line : limit)

  return {
    // `stream` leaves out a character the limit cut in two.
    text: new TextDecoder().decode(shown, {stream: true}),
    shownSize: shown.length,
  }
}
