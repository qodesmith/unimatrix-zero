import type {Components, DiagramPlugin, MermaidOptions} from 'streamdown'

import 'katex/dist/katex.min.css'

import {useShownTheme} from '#modules/theme/main'
import {useEffect, useState} from 'react'
import {Streamdown} from 'streamdown'

import {
  hasDiagram,
  loadedMermaid,
  loadMermaid,
  pluginsFor,
  rehypePlugins,
  themedMermaid,
} from '../plugins'
import {DiagramError} from './DiagramError'
import {RemoteImage} from './RemoteImage'

const components: Components = {img: RemoteImage}
const mermaidOptions: MermaidOptions = {errorComponent: DiagramError}

function useMermaid(needed: boolean) {
  const [createMermaid, setCreateMermaid] = useState(loadedMermaid)

  useEffect(() => {
    if (!needed || createMermaid) return undefined

    let current = true

    async function load() {
      const loaded = await loadMermaid()

      if (current) setCreateMermaid(() => loaded)
    }

    void load()

    return () => {
      current = false
    }
  }, [needed, createMermaid])

  return createMermaid
}

interface ReplyMarkdownProps {
  text: string
  streaming: boolean
}

export function ReplyMarkdown({text, streaming}: ReplyMarkdownProps) {
  const shown = useShownTheme()
  const createMermaid = useMermaid(hasDiagram(text))
  const plugins = pluginsFor(shown.theme)

  const mermaid: DiagramPlugin | null =
    createMermaid && themedMermaid(createMermaid, shown)

  return (
    <Streamdown
      isAnimating={streaming}
      plugins={mermaid ? {...plugins, mermaid} : plugins}
      mermaid={mermaidOptions}
      rehypePlugins={rehypePlugins}
      components={components}
      linkSafety={{enabled: false}}
      className="flex flex-col gap-3 [&_pre]:text-xs"
    >
      {text}
    </Streamdown>
  )
}
