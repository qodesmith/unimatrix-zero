import {followColorScheme, themeFor, useThemes} from '#modules/theme/main'
import {useLayoutEffect} from 'react'

import {useSettings} from '../use-settings'

export function FollowTheme() {
  const {themeId} = useSettings()
  const theme = themeFor(useThemes(), themeId)

  useLayoutEffect(() => followColorScheme(theme), [theme])

  return null
}
