import type {FolderSkillRef, PluginSkillRef} from '@uz/contract/skills'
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
  wholePluginIds: string[]
}

export function TreeToolsSection({
  treeId,
  tools,
  mcpServerIds,
  folderSkills,
  pluginSkills,
  wholePluginIds,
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
        mcpServerIds={mcpServerIds}
        wholePluginIds={wholePluginIds}
      />
      <p className="text-sm text-muted-foreground">
        Applies from this Tree’s next Reply.
      </p>
    </section>
  )
}
