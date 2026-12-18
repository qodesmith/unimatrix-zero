function slides(group: HTMLElement | null) {
  return [...(group?.children ?? [])]
    .flatMap(child => child.getAnimations())
    .filter(animation => animation.playState !== 'finished')
}

/**
 * Waits a frame so the panels' transitions have started, then until none runs:
 * a panel resized mid-slide cancels its transition and starts another.
 */
export function settleToggle(group: HTMLElement | null) {
  let current = true

  async function settle(): Promise<void> {
    if (!current) return

    const running = slides(group)

    if (running.length === 0) {
      group?.removeAttribute('data-toggling')

      return
    }

    await Promise.allSettled(running.map(async slide => slide.finished))

    await settle()
  }

  const frame = requestAnimationFrame(() => void settle())

  return () => {
    current = false
    cancelAnimationFrame(frame)
  }
}
