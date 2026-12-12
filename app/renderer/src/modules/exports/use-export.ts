import type {ExportFormat} from '@uz/contract/commands'

import {bridge} from '#modules/bridge/main'
import {useMutation, useQuery} from '@tanstack/react-query'

/** A Thread ends at its Reply; a Tree is exported whole. */
export type ExportTarget =
  | {kind: 'thread'; replyId: string}
  | {kind: 'tree'; treeName: string}

export type TreeFormat = Exclude<ExportFormat['kind'], 'thread'>

export interface ExportChoice {
  treeId: string
  target: ExportTarget
  treeFormat: TreeFormat
  includeSystemPrompt: boolean
}

function asCommand({
  treeId,
  target,
  treeFormat,
  includeSystemPrompt,
}: ExportChoice) {
  const format: ExportFormat =
    target.kind === 'thread'
      ? {kind: 'thread', replyId: target.replyId}
      : {kind: treeFormat}

  return {treeId, format, includeSystemPrompt}
}

/**
 * Built again each time the dialog opens, so it holds the Turns as they are
 * now.
 */
export function useExportPreview(choice: ExportChoice) {
  const command = asCommand(choice)

  return useQuery({
    queryKey: ['export', command],
    gcTime: 0,
    queryFn: async () => {
      const outcome = await bridge().send({type: 'export.preview', ...command})

      if (!outcome.ok) throw new Error(outcome.error.message)

      return outcome.value
    },
  })
}

/** Resolves true once saved, false when the user canceled the picker. */
export function useExportSave() {
  return useMutation({
    mutationFn: async (choice: ExportChoice) => {
      const outcome = await bridge().send({
        type: 'export.save',
        ...asCommand(choice),
      })

      if (!outcome.ok) throw new Error(outcome.error.message)

      return outcome.value.saved
    },
  })
}
