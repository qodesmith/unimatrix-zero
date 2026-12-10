import type {TreeModeChoice} from '../tree-mode'
import type {PermissionMode} from '@uz/contract/permissions'

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '#shadcn/ui/select'
import {ShieldIcon} from 'lucide-react'
import {useEffect} from 'react'
import {toast} from 'sonner'

import {MODE_NAMES} from '../modes'
import {useTreeMode} from '../tree-mode'
import {useSandboxNotice} from '../use-sandbox-notice'
import {SandboxNotice} from './SandboxNotice'

interface PermissionModeLabelProps {
  treeId: string
  ownMode: PermissionMode | null
}

export function PermissionModeLabel({
  treeId,
  ownMode,
}: PermissionModeLabelProps) {
  const mode = useTreeMode(treeId, ownMode)
  const sandbox = useSandboxNotice()
  const name = MODE_NAMES[mode.effective]
  const shown = ownMode === null ? name : `${name} · this Tree`

  useEffect(() => {
    if (mode.error !== null) toast(mode.error)
  }, [mode.error])

  async function pick(choice: TreeModeChoice) {
    const chosen = await mode.choose(choice)

    if (chosen !== null) sandbox.chosen(chosen)
  }

  return (
    <>
      <Select<TreeModeChoice>
        value={mode.choice}
        onValueChange={choice => {
          if (choice !== null) void pick(choice)
        }}
      >
        <SelectTrigger
          aria-label={`Permission mode: ${shown}`}
          className="h-6 max-w-56 gap-1 border-transparent bg-transparent px-1.5 font-normal text-muted-foreground shadow-none hover:bg-muted aria-expanded:bg-muted dark:bg-transparent dark:hover:bg-muted/50"
        >
          <ShieldIcon />
          <SelectValue>
            <span className="truncate">{shown}</span>
          </SelectValue>
        </SelectTrigger>
        <SelectContent className="w-auto min-w-48">
          <SelectGroup>
            <SelectLabel>Applies to this Tree from its next Reply.</SelectLabel>
            {mode.choices.map(({value, label}) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      {sandbox.notice && (
        <SandboxNotice words={sandbox.notice} onClose={sandbox.close} />
      )}
    </>
  )
}
