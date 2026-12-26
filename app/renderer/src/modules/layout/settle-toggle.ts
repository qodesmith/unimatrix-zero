function slides(group: HTMLElement | null) {
  return [...(group?.children ?? [])]
    .flatMap(child => child.getAnimations())
    .filter(animation => animation.playState !== 'finished')
}

export function settleToggle(group: HTMLElement | null) {
  let current = true

  function endToggle() {
    group?.removeAttribute('data-toggling')
  }

  function onPointerDown(event: PointerEvent) {
    if (!event.defaultPrevented) return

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
