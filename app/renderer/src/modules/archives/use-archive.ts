import type {ArchiveTarget} from '@uz/contract/archives'

import {bridge} from '#modules/bridge/main'
import {useMutation, useQuery} from '@tanstack/react-query'

/** What to archive, with the Tree's name for the dialog's title. */
export type ArchiveOf =
  | (Extract<ArchiveTarget, {kind: 'tree'}> & {treeName: string})
  | Extract<ArchiveTarget, {kind: 'everything'}>

export function targetOf(of: ArchiveOf): ArchiveTarget {
  return of.kind === 'tree' ? {kind: 'tree', treeId: of.treeId} : of
}

/** Measured again each time the dialog opens, so the sizes are current. */
export function useArchiveContents(target: ArchiveTarget) {
  return useQuery({
    queryKey: ['archive', target],
    gcTime: 0,
    queryFn: async () => {
      const outcome = await bridge().send({type: 'archive.contents', target})

      if (!outcome.ok) throw new Error(outcome.error.message)

      return outcome.value
    },
  })
}

/** Resolves true once saved, false when the user canceled the picker. */
export function useArchiveSave() {
  return useMutation({
    mutationFn: async (target: ArchiveTarget) => {
      const outcome = await bridge().send({type: 'archive.save', target})

      if (!outcome.ok) throw new Error(outcome.error.message)

      return outcome.value.saved
    },
  })
}
