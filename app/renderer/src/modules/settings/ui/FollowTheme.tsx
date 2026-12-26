import {
  followColorScheme,
  rememberTheme,
  themeFor,
  useLoadedThemes,
} from '#modules/theme/main'
import {useLayoutEffect} from 'react'

import {useSettings} from '../use-settings'

export function FollowTheme() {
  const themeId = useSettings(settings => settings.themeId)
  const themes = useLoadedThemes()
  const theme = themes && themeFor(themes, themeId)

  useLayoutEffect(() => {
    if (!theme) return undefined

    rememberTheme(theme)

    return followColorScheme(theme)
  }, [theme])

  return null
}
