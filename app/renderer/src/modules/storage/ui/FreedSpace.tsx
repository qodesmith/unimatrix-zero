import type {StorageTarget} from '@uz/contract/storage'

import {useStorageFigure} from '../use-storage'
import {freedWords} from '../words'

/** Shows nothing until main answers, or if it can't: deleting never waits. */
export function FreedSpace({target}: {target: StorageTarget}) {
  const figure = useStorageFigure(target)

  if (!figure.isSuccess) return null

  return (
    <p className="text-sm text-muted-foreground">{freedWords(figure.data)}</p>
  )
}
