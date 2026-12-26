import type {ModelPick, WantedModel} from '../pick-model'
import type {Ref} from 'react'

import {ProviderMark, useConnectionActions} from '#modules/connections/main'
import {InputGroupButton} from '#shadcn/ui/input-group'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '#shadcn/ui/select'
import {PROVIDER_NAMES} from '@uz/contract/providers'
import {cn} from 'cn'

import {pickedFrom} from '../pick-model'

function sameEntry(a: WantedModel, b: WantedModel) {
  return a.provider === b.provider && a.entry === b.entry
}

interface ModelPickerProps {
  pick: ModelPick
  onPick: (picked: WantedModel) => void
  className?: string
  triggerRef?: Ref<HTMLButtonElement>
}

export function ModelPicker({
  pick,
  onPick,
  className,
  triggerRef,
}: ModelPickerProps) {
  const {openSignInAgain} = useConnectionActions()
  const {selected, groups, signInAgain} = pick

  return (
    <>
      {signInAgain && (
        <InputGroupButton
          variant="outline"
          onClick={() => void openSignInAgain(signInAgain)}
        >
          Sign in again
        </InputGroupButton>
      )}
      <Select<WantedModel>
        value={selected}
        isItemEqualToValue={sameEntry}
        onValueChange={picked => {
          if (picked) onPick(picked)
        }}
      >
        <SelectTrigger
          ref={triggerRef}
          aria-label="Model"
          className={cn(
            'h-6 max-w-48 gap-1 border-transparent bg-transparent px-1.5 shadow-none hover:bg-muted aria-expanded:bg-muted dark:bg-transparent dark:hover:bg-muted/50',
            className
          )}
        >
          <SelectValue>
            {selected ? (
              <>
                <ProviderMark provider={selected.provider} />
                <span className="truncate">{selected.name}</span>
              </>
            ) : (
              'No Model'
            )}
          </SelectValue>
        </SelectTrigger>
        <SelectContent className="w-auto min-w-48">
          {groups.map(({provider, models}) => (
            <SelectGroup key={provider}>
              <SelectLabel className="flex items-center gap-1.5">
                <ProviderMark provider={provider} />
                {PROVIDER_NAMES[provider]}
              </SelectLabel>
              {models.map(model => (
                <SelectItem
                  key={model.id}
                  value={pickedFrom(provider, model)}
                  disabled={model.needsAppUpdate}
                >
                  {model.name}
                  {model.needsAppUpdate && (
                    <span className="ml-auto text-xs text-muted-foreground">
                      Needs an app update
                    </span>
                  )}
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
    </>
  )
}
