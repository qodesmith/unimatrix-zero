import type {PluginSkillRef} from '@uz/contract/skills'

import {useRescan} from '../use-skills'
import {TreePlugins} from './TreePlugins'
import {TreeSkills} from './TreeSkills'

interface TreeSkillsAndPluginsProps {
  treeId: string
  skillNames: string[]
  pluginSkills: PluginSkillRef[]
  mcpServerIds: string[]
}

export function TreeSkillsAndPlugins({
  treeId,
  skillNames,
  pluginSkills,
  mcpServerIds,
}: TreeSkillsAndPluginsProps) {
  useRescan()

  return (
    <>
      <TreeSkills treeId={treeId} skillNames={skillNames} />
      <TreePlugins
        treeId={treeId}
        pluginSkills={pluginSkills}
        mcpServerIds={mcpServerIds}
      />
    </>
  )
}
