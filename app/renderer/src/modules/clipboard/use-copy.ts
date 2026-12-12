import {useEffect, useState} from 'react'

const COPIED_MS = 1500

export function useCopy() {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return undefined

    const timer = setTimeout(() => setCopied(false), COPIED_MS)

    return () => clearTimeout(timer)
  }, [copied])

  return {
    copied,
    copy: (text: string) => {
      void navigator.clipboard.writeText(text).then(() => setCopied(true))
    },
  }
}
