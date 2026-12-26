import type {ModelChoice} from '@uz/contract/providers'
import type {Reply} from '@uz/contract/turns'

import {useSettings} from '#modules/settings/main'
import {use} from 'react'

import {CanvasContext} from './canvas-context'
import {contextSizeAt, forksAt, reReadNote} from './re-read'

export function useReReadNote(
  attachedTo: Reply | null,
  to: ModelChoice | null
) {
  const shown = useSettings(settings => settings.reReadNote)
  const canvas = use(CanvasContext)

  if (!shown || !canvas) return null

  return reReadNote({
    attachedTo,
    context: contextSizeAt(canvas.index, attachedTo),
    to,
    systemPromptId: canvas.systemPromptId,
    forking: forksAt(canvas.index, attachedTo),
  })
}
