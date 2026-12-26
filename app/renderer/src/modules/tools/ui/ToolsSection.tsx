import type {TreeTools} from '@uz/contract/tools'

import {McpServersGroup} from '#modules/mcp-servers/main'
import {Group, useSettings, useUpdateSettings} from '#modules/settings/main'
import {SkillLibraries} from '#modules/skills/main'
import {FieldDescription} from '#shadcn/ui/field'
import {useState} from 'react'

import {ToolSwitches} from './ToolSwitches'

interface ToolsSectionProps {
  openTreeId: string | null
}

export function ToolsSection({openTreeId}: ToolsSectionProps) {
  const toolDefaults = useSettings(settings => settings.toolDefaults)
  const update = useUpdateSettings()
  const [saved, setSaved] = useState(false)

  async function save(changes: Partial<TreeTools>) {
    setSaved(false)

    const outcome = await update({
      toolDefaults: {...toolDefaults, ...changes},
    })

    setSaved(outcome.ok)
  }

  return (
    <>
      <Group
        legend="Defaults for new Trees"
        reachNote="A Tree you already made keeps its own switches. Change them in its Tree panel, from the ⋯ menu beside its name in the sidebar."
      >
        <ToolSwitches
          tools={toolDefaults}
          onChange={changes => void save(changes)}
        />
        {/* Always rendered, so a screen reader announces the text when it appears. */}
        <FieldDescription role="status">
          {saved &&
            'Saved for new Trees. Trees you already made kept their own.'}
        </FieldDescription>
      </Group>
      <McpServersGroup openTreeId={openTreeId} />
      <SkillLibraries openTreeId={openTreeId} />
    </>
  )
}
