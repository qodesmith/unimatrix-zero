import type {ArchiveTarget} from '@uz/contract/archives'

import {bridge} from '#modules/bridge/main'
import {useMutation, useQuery} from '@tanstack/react-query'

export type ArchiveOf =
  | (Extract<ArchiveTarget, {kind: 'tree'}> & {treeName: string})
  | Extract<ArchiveTarget, {kind: 'everything'}>

export function targetOf(of: ArchiveOf): ArchiveTarget {
  return of.kind === 'tree' ? {kind: 'tree', treeId: of.treeId} : of
}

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

export function useArchiveSave() {
  return useMutation({
    mutationFn: async (target: ArchiveTarget) => {
      const outcome = await bridge().send({type: 'archive.save', target})

      if (!outcome.ok) throw new Error(outcome.error.message)

      return outcome.value.saved
    },
  })
}
