import type {PermissionMode} from '@uz/contract/permissions'
import type {Tree} from '@uz/contract/trees'
import type {ComponentType} from 'react'

import {Refusal, useCommand} from '#modules/bridge/main'
import {Choice, useSettings, useUpdateSettings} from '#modules/settings/main'
import {Button} from '#shadcn/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#shadcn/ui/collapsible'
import {ChevronRightIcon} from 'lucide-react'
import {useState} from 'react'

import {MODES} from '../modes'
import {listedOnNarrowing} from '../narrowing'
import {useSandboxNotice} from '../use-sandbox-notice'
import {NarrowingPrompt} from './NarrowingPrompt'
import {OwnMode} from './OwnMode'
import {SandboxLine, SandboxNotice} from './SandboxNotice'

interface PermissionsSectionProps {
  trees: readonly Tree[]
  TreeTitle: ComponentType<{tree: Tree}>
  onOpenTreePanel: (treeId: string) => void
}

interface Narrowing {
  to: PermissionMode
  trees: Tree[]
}

export function PermissionsSection({
  trees,
  TreeTitle,
  onOpenTreePanel,
}: PermissionsSectionProps) {
  const {permissionMode} = useSettings()
  const update = useUpdateSettings()
  const toGlobal = useCommand()
  const [narrowing, setNarrowing] = useState<Narrowing | null>(null)
  const sandbox = useSandboxNotice()

  async function changeGlobal(mode: PermissionMode) {
    const wide = listedOnNarrowing(trees, permissionMode, mode)

    if (!(await update({permissionMode: mode}))) return

    sandbox.chosen(mode)

    if (wide.length > 0) setNarrowing({to: mode, trees: wide})
  }

  function switchToGlobal(treeIds: string[]) {
    void toGlobal.run({type: 'trees.use-global-permission-mode', treeIds})
  }

  return (
    <div className="flex flex-col gap-4">
      <Choice
        legend="Permission mode"
        reachNote="Every Tree that doesn't use its own mode, from the next Reply."
        value={permissionMode}
        options={MODES}
        onChange={mode => void changeGlobal(mode)}
      />
      <SandboxLine line={sandbox.lineFor(permissionMode)} />
      <OwnModeTrees
        trees={trees.filter(tree => tree.permissionMode !== null)}
        TreeTitle={TreeTitle}
        onOpenTreePanel={onOpenTreePanel}
        onReset={switchToGlobal}
      />
      <Refusal error={toGlobal.error} />
      {sandbox.notice && (
        <SandboxNotice words={sandbox.notice} onClose={sandbox.close} />
      )}
      {narrowing && !sandbox.notice && (
        <NarrowingPrompt
          newGlobalMode={narrowing.to}
          trees={narrowing.trees}
          TreeTitle={TreeTitle}
          onSwitch={switchToGlobal}
          onClose={() => setNarrowing(null)}
        />
      )}
    </div>
  )
}

interface OwnModeTreesProps {
  trees: readonly Tree[]
  TreeTitle: ComponentType<{tree: Tree}>
  onOpenTreePanel: (treeId: string) => void
  onReset: (treeIds: string[]) => void
}

function OwnModeTrees({
  trees,
  TreeTitle,
  onOpenTreePanel,
  onReset,
}: OwnModeTreesProps) {
  if (trees.length === 0) return null

  const count =
    trees.length === 1
      ? '1 Tree uses its own mode'
      : `${trees.length} Trees use their own mode`

  return (
    <Collapsible className="flex flex-col gap-2">
      <CollapsibleTrigger
        render={<Button variant="ghost" size="sm" className="self-start" />}
        className="group/own-modes -ml-2"
      >
        <ChevronRightIcon className="transition-transform group-aria-expanded/own-modes:rotate-90" />
        {count}
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-3">
        <ul
          aria-label="Trees that use their own mode"
          className="flex flex-col divide-y rounded-md border"
        >
          {trees.map(tree => (
            <li
              key={tree.id}
              className="flex items-center gap-2 px-3 py-1.5 text-sm"
            >
              <Button
                variant="link"
                size="sm"
                className="h-auto min-w-0 truncate p-0"
                onClick={() => onOpenTreePanel(tree.id)}
              >
                <TreeTitle tree={tree} />
              </Button>
              <OwnMode mode={tree.permissionMode} />
            </li>
          ))}
        </ul>
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => onReset(trees.map(tree => tree.id))}
        >
          Reset all to global
        </Button>
      </CollapsibleContent>
    </Collapsible>
  )
}
