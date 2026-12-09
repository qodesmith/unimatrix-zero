import type {
  FolderSkillRef,
  OwnSkillSwitch,
  PluginSkillRef,
} from '@uz/contract/skills'
import type {TreeTools} from '@uz/contract/tools'

import {Refusal, useCommand} from '#modules/bridge/main'
import {TreeMcpServers} from '#modules/mcp-servers/main'
import {TreeSkillsAndPlugins} from '#modules/skills/main'
import {useId} from 'react'

import {ToolSwitches} from './ToolSwitches'

interface TreeToolsSectionProps {
  treeId: string
  tools: TreeTools
  mcpServerIds: string[]
  folderSkills: FolderSkillRef[]
  pluginSkills: PluginSkillRef[]
  ownSkills: OwnSkillSwitch[]
  wholePluginIds: string[]
  linked: boolean
  shownReplyId: string | null
}

export function TreeToolsSection({
  treeId,
  tools,
  mcpServerIds,
  folderSkills,
  pluginSkills,
  ownSkills,
  wholePluginIds,
  linked,
  shownReplyId,
}: TreeToolsSectionProps) {
  const headingId = useId()
  const setTools = useCommand()

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h3 id={headingId} className="text-sm font-medium">
        Tools
      </h3>
      <ToolSwitches
        tools={tools}
        subagentsNote="On ChatGPT, a Thread or Branch started while this was off, or before this switch existed, never gets them: start a new Tree with Subagents on to use them."
        onChange={changes =>
          void setTools.run({type: 'tree.set-tools', treeId, changes})
        }
      />
      <Refusal error={setTools.error} />
      <TreeMcpServers treeId={treeId} mcpServerIds={mcpServerIds} />
      <TreeSkillsAndPlugins
        treeId={treeId}
        folderSkills={folderSkills}
        pluginSkills={pluginSkills}
        ownSkills={ownSkills}
        mcpServerIds={mcpServerIds}
        wholePluginIds={wholePluginIds}
        linked={linked}
        shownReplyId={shownReplyId}
      />
      <p className="text-sm text-muted-foreground">
        Applies from this Tree’s next Reply.
      </p>
    </section>
  )
}
