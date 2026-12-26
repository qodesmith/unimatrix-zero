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

  function endToggle() {
    group?.removeAttribute('data-toggling')
  }

  // The Group grabs a divider from a few pixels around it, so the press can
  // land on a panel. It prevents the default only when it grabs one.
  function onPointerDown(event: PointerEvent) {
    if (!event.defaultPrevented) return

    // Removing `data-toggling` alone leaves a running transition to play out.
    for (const slide of slides(group)) slide.finish()

    endToggle()
  }

  async function settle(): Promise<void> {
    if (!current) return

    const running = slides(group)

    if (running.length === 0) {
      endToggle()

      return
    }

    await Promise.allSettled(running.map(async slide => slide.finished))

    await settle()
  }

  const frame = requestAnimationFrame(() => void settle())
  group?.addEventListener('pointerdown', onPointerDown)

  return () => {
    current = false
    cancelAnimationFrame(frame)
    group?.removeEventListener('pointerdown', onPointerDown)
  }
}
