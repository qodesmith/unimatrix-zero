const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-([\w.]+))?/

export function compareVersions(a: string, b: string) {
  const [, ...left] = VERSION.exec(a) ?? []
  const [, ...right] = VERSION.exec(b) ?? []

  for (let index = 0; index < 3; index++) {
    const difference = Number(left[index]) - Number(right[index])

    if (difference !== 0) return difference
  }

  const [leftPre, rightPre] = [left[3], right[3]]

  if (leftPre === rightPre) return 0

  if (leftPre === undefined) return 1

  if (rightPre === undefined) return -1

  return leftPre < rightPre ? -1 : 1
}
