import type {
  FolderSkillRef,
  OwnSkillSwitch,
  PluginSkillRef,
} from '@uz/contract/skills'

import {useRescan} from '../use-skills'
import {TreeOwnSkills} from './TreeOwnSkills'
import {TreePlugins} from './TreePlugins'
import {TreeSkills} from './TreeSkills'

interface TreeSkillsAndPluginsProps {
  treeId: string
  folderSkills: FolderSkillRef[]
  pluginSkills: PluginSkillRef[]
  ownSkills: OwnSkillSwitch[]
  mcpServerIds: string[]
  wholePluginIds: string[]
  linked: boolean
  /** The Reply the Files section follows; null lists the Linked folder. */
  shownReplyId: string | null
}

export function TreeSkillsAndPlugins({
  treeId,
  folderSkills,
  pluginSkills,
  ownSkills,
  mcpServerIds,
  wholePluginIds,
  linked,
  shownReplyId,
}: TreeSkillsAndPluginsProps) {
  useRescan()

  return (
    <>
      <TreeSkills
        treeId={treeId}
        folderSkills={folderSkills}
        ownSkills={ownSkills}
      />
      <TreeOwnSkills
        treeId={treeId}
        linked={linked}
        replyId={shownReplyId}
        switches={{folderSkills, pluginSkills, ownSkills}}
      />
      <TreePlugins
        treeId={treeId}
        pluginSkills={pluginSkills}
        ownSkills={ownSkills}
        mcpServerIds={mcpServerIds}
        wholePluginIds={wholePluginIds}
      />
    </>
  )
}
