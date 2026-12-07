import type {FolderSkillRef, PluginSkillRef} from '@uz/contract/skills'

import {useRescan} from '../use-skills'
import {TreePlugins} from './TreePlugins'
import {TreeSkills} from './TreeSkills'

interface TreeSkillsAndPluginsProps {
  treeId: string
  folderSkills: FolderSkillRef[]
  pluginSkills: PluginSkillRef[]
  mcpServerIds: string[]
  wholePluginIds: string[]
}

export function TreeSkillsAndPlugins({
  treeId,
  folderSkills,
  pluginSkills,
  mcpServerIds,
  wholePluginIds,
}: TreeSkillsAndPluginsProps) {
  useRescan()

  return (
    <>
      <TreeSkills treeId={treeId} folderSkills={folderSkills} />
      <TreePlugins
        treeId={treeId}
        pluginSkills={pluginSkills}
        mcpServerIds={mcpServerIds}
        wholePluginIds={wholePluginIds}
      />
    </>
  )
}
