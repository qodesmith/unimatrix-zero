export function durationMs(time: string) {
  const value = Number.parseFloat(time)

  if (Number.isNaN(value)) return 0

  return time.trim().endsWith('ms') ? value : value * 1000
}

export function slideMs() {
  return durationMs(
    getComputedStyle(document.documentElement).getPropertyValue(
      '--transition-duration-slide'
    )
  )
}
