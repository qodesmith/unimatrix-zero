export type WhenIdle = (close: () => void) => () => void

export function idleFor(ms: number): WhenIdle {
  return close => {
    const timer = setTimeout(close, ms)

    return () => clearTimeout(timer)
  }
}
