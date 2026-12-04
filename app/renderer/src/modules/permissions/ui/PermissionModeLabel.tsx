import type {TreeModeChoice} from '../tree-mode'
import type {PermissionMode} from '@uz/contract/permissions'

import {Refusal} from '#modules/bridge/main'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '#shadcn/ui/dropdown-menu'
import {InputGroupButton} from '#shadcn/ui/input-group'
import {ShieldIcon} from 'lucide-react'

import {MODE_NAMES} from '../modes'
import {useTreeMode} from '../tree-mode'

interface PermissionModeLabelProps {
  treeId: string
  ownMode: PermissionMode | null
}

export function PermissionModeLabel({
  treeId,
  ownMode,
}: PermissionModeLabelProps) {
  const mode = useTreeMode(treeId, ownMode)
  const name = MODE_NAMES[mode.effective]
  const shown = ownMode === null ? name : `${name} · this Tree`

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <InputGroupButton className="h-6 gap-1 px-1.5 font-normal text-muted-foreground" />
        }
        aria-label={`Permission mode: ${shown}`}
      >
        <ShieldIcon />
        <span className="truncate">{shown}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto">
        <DropdownMenuGroup>
          <DropdownMenuLabel>
            Applies to this Tree from its next Reply.
          </DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={mode.choice}
            onValueChange={(choice: TreeModeChoice) => mode.choose(choice)}
          >
            {mode.choices.map(({value, label}) => (
              <DropdownMenuRadioItem key={value} value={value}>
                {label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        {mode.error !== null && (
          <div className="max-w-64 px-2 py-1.5">
            <Refusal error={mode.error} />
          </div>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
