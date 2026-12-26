export interface TextStart {
  text: string
  shownSize: number
}

export function textStart(bytes: Uint8Array, limit: number): TextStart {
  const line = bytes.lastIndexOf(0x0a, limit)
  const shown = bytes.subarray(0, line >= limit / 2 ? line : limit)

  return {
    text: new TextDecoder().decode(shown, {stream: true}),
    shownSize: shown.length,
  }
}
