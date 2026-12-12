import type {Command, ExportFormat} from '@uz/contract/commands'

import {bridge} from '#modules/bridge/main'
import {useMutation, useQuery} from '@tanstack/react-query'

export type ExportTarget =
  | Extract<ExportFormat, {kind: 'thread'}>
  | {kind: 'tree'; treeName: string}

export type TreeFormat = Exclude<ExportFormat['kind'], 'thread'>

type ExportRequest = Omit<Extract<Command, {type: 'export.preview'}>, 'type'>

/**
 * Built again each time the dialog opens, so it holds the Turns as they are
 * now.
 */
export function useExportPreview(request: ExportRequest) {
  return useQuery({
    queryKey: ['export', request],
    gcTime: 0,
    queryFn: async () => {
      const outcome = await bridge().send({type: 'export.preview', ...request})

      if (!outcome.ok) throw new Error(outcome.error.message)

      return outcome.value
    },
  })
}

/** Resolves true once saved, false when the user canceled the picker. */
export function useExportSave() {
  return useMutation({
    mutationFn: async (request: ExportRequest) => {
      const outcome = await bridge().send({type: 'export.save', ...request})

      if (!outcome.ok) throw new Error(outcome.error.message)

      return outcome.value.saved
    },
  })
}
