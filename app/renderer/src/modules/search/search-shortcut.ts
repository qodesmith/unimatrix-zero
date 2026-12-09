import {useEffect, useEffectEvent} from 'react'

type KeyPress = Pick<
  KeyboardEvent,
  'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'
>

/** ⌘K on a Mac, Ctrl+K elsewhere. */
function isSearchShortcut(press: KeyPress) {
  return (
    (press.metaKey || press.ctrlKey) &&
    !press.altKey &&
    !press.shiftKey &&
    press.key.toLowerCase() === 'k'
  )
}

export function useSearchShortcut(onSearch: () => void) {
  const search = useEffectEvent(onSearch)

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!isSearchShortcut(event)) return

      event.preventDefault()
      search()
    }

    globalThis.addEventListener('keydown', onKeyDown)

    return () => globalThis.removeEventListener('keydown', onKeyDown)
  }, [])
}
