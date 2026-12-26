import type {Theme} from '@uz/contract/theme'

import {parseThemeFile} from '@uz/contract/theme'

const texts = import.meta.glob<string>('./themes/*.json', {
  query: '?raw',
  import: 'default',
  eager: true,
})

const urls = import.meta.glob<string>('./themes/*.json', {
  query: '?url',
  import: 'default',
  eager: true,
})

interface GalleryTheme {
  theme: Theme
  url: string
  fileName: string
}

export function galleryThemes(): GalleryTheme[] {
  return Object.entries(texts).map(([file, text]) => {
    const parsed = parseThemeFile(text)

    const url = urls[file]

    if (!parsed.ok) throw new Error(`${file}: ${parsed.error}`)

    if (url === undefined) throw new Error(`${file} has no address`)

    return {
      theme: parsed.value,
      url,
      fileName: file.slice(file.lastIndexOf('/') + 1),
    }
  })
}
