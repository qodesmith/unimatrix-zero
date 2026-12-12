import type {ThemeId} from '@uz/contract/theme'

import {bridge} from '#modules/bridge/main'
import {isShikiTheme} from '#modules/markdown/main'
import {parseThemeFile} from '@uz/contract/theme'
import {useState} from 'react'

import {useUpdateSettings} from './use-settings'

type Message = {kind: 'note' | 'error'; text: string} | null

/**
 * Imports a Theme file and selects it; exports a Theme through main's save
 * dialog.
 */
export function useThemeFiles() {
  const update = useUpdateSettings()
  const [message, setMessage] = useState<Message>(null)

  async function importFile(file: File) {
    const parsed = parseThemeFile(await file.text(), {isShikiTheme})

    if (!parsed.ok) {
      setMessage({kind: 'error', text: parsed.error})

      return
    }

    const outcome = await bridge().send({
      type: 'theme.import',
      theme: parsed.value,
    })

    if (!outcome.ok) {
      setMessage({kind: 'error', text: outcome.error.message})

      return
    }

    const {entry, replaced} = outcome.value

    setMessage({
      kind: 'note',
      text: `${replaced ? 'Replaced' : 'Imported'} ${entry.theme.name}`,
    })
    await update({themeId: entry.id})
  }

  async function exportTheme(id: ThemeId) {
    const outcome = await bridge().send({type: 'theme.export', id})

    setMessage(outcome.ok ? null : {kind: 'error', text: outcome.error.message})
  }

  return {message, importFile, exportTheme}
}
