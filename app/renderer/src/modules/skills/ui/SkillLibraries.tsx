import {useRescan} from '../use-skills'
import {PluginsGroup} from './PluginsGroup'
import {SkillFoldersGroup} from './SkillFoldersGroup'

interface SkillLibrariesProps {
  openTreeId: string | null
}

export function SkillLibraries({openTreeId}: SkillLibrariesProps) {
  useRescan()

  return (
    <>
      <SkillFoldersGroup openTreeId={openTreeId} />
      <PluginsGroup openTreeId={openTreeId} />
    </>
  )
}
