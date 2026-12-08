export function nextJump(ids: readonly string[], last: string | null) {
  const at = last === null ? -1 : ids.indexOf(last)

  return ids[(at + 1) % ids.length]
}
