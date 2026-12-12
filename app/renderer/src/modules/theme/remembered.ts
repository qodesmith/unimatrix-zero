import type {Theme} from '@uz/contract/theme'

import {hearth, parseThemeFile} from '@uz/contract/theme'

const KEY = 'uz:shown-theme'

/**
 * The window opens before main's snapshot names the chosen Theme, so it paints
 * the Theme it showed last. A copy only: the Theme itself lives in SQLite.
 */
export function rememberedTheme(
  storage: Pick<Storage, 'getItem'> = localStorage
): Theme {
  const text = storage.getItem(KEY)
  const parsed = text === null ? null : parseThemeFile(text)

  return parsed?.ok ? parsed.value : hearth
}

export function rememberTheme(
  theme: Theme,
  storage: Pick<Storage, 'setItem'> = localStorage
) {
  storage.setItem(KEY, JSON.stringify(theme))
}
