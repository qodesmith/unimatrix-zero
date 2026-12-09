import {useEffect, useRef} from 'react'

type KeyPress = Pick<
  KeyboardEvent,
  'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'
>

/** ⌘K on a Mac, Ctrl+K elsewhere. */
export function isSearchShortcut(press: KeyPress) {
  return (
    (press.metaKey || press.ctrlKey) &&
    !press.altKey &&
    !press.shiftKey &&
    press.key.toLowerCase() === 'k'
  )
}

export function useSearchShortcut(onSearch: () => void) {
  const latest = useRef(onSearch)

  useEffect(() => {
    latest.current = onSearch
  })

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!isSearchShortcut(event)) return

      event.preventDefault()
      latest.current()
    }

    globalThis.addEventListener('keydown', onKeyDown)

    return () => globalThis.removeEventListener('keydown', onKeyDown)
  }, [])
}
