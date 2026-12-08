import type {Tree} from '@uz/contract/trees'

import {TreePermissions} from '#modules/permissions/main'
import {TreeSystemPrompt} from '#modules/system-prompts/main'
import {TreeToolsSection} from '#modules/tools/main'
import {useShownReplyOf} from '#modules/tree-files/main'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '#shadcn/ui/sheet'

import {TreeSetupCommand} from './TreeSetupCommand'
import {TreeTitle} from './TreeTitle'

interface TreePanelProps {
  tree: Tree
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function TreePanel({tree, open, onOpenChange}: TreePanelProps) {
  const shownReplyId = useShownReplyOf(tree.id)

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full gap-0 p-0 data-[side=right]:sm:max-w-xl">
        <SheetHeader className="border-b pr-12">
          <SheetTitle>Tree panel</SheetTitle>
          <SheetDescription className="truncate">
            <TreeTitle tree={tree} />
          </SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto p-4">
          <TreeSystemPrompt
            key={tree.systemPrompt.id}
            treeId={tree.id}
            systemPrompt={tree.systemPrompt}
          />
          <TreeToolsSection
            treeId={tree.id}
            tools={tree.tools}
            mcpServerIds={tree.mcpServerIds}
            folderSkills={tree.folderSkills}
            pluginSkills={tree.pluginSkills}
            ownSkills={tree.ownSkills}
            wholePluginIds={tree.wholePluginIds}
            linked={tree.linkedFolder !== null}
            shownReplyId={shownReplyId}
          />
          <TreePermissions tree={tree} />
          <TreeSetupCommand
            key={tree.setupCommand}
            treeId={tree.id}
            setupCommand={tree.setupCommand}
          />
        </div>
      </SheetContent>
    </Sheet>
  )
}
