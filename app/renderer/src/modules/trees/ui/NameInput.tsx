import type {KeyboardEvent} from 'react'

import {Input} from '#shadcn/ui/input'
import {useRef, useState} from 'react'

interface NameInputProps {
  label: string
  initial: string
  maxLength: number
  /** Null when the name is unchanged, empty or abandoned. */
  onDone: (name: string | null) => void
}

export function NameInput({label, initial, maxLength, onDone}: NameInputProps) {
  const [name, setName] = useState(initial)
  // Enter and Escape unmount the input, which can also fire a blur.
  const done = useRef(false)

  function finish(result: string | null) {
    if (done.current) return
    done.current = true
    onDone(result)
  }

  function commit() {
    const trimmed = name.trim()
    finish(trimmed === '' || trimmed === initial ? null : trimmed)
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Enter') commit()

    if (event.key === 'Escape') finish(null)
  }

  return (
    <Input
      aria-label={label}
      autoFocus
      maxLength={maxLength}
      className="h-8 bg-background px-2"
      value={name}
      onChange={event => setName(event.target.value)}
      onFocus={event => event.currentTarget.select()}
      onKeyDown={onKeyDown}
      onBlur={commit}
    />
  )
}
