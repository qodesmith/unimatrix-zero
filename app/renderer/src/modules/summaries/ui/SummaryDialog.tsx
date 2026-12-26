import type {WantedModel} from '#modules/models/main'
import type {SummaryTarget} from '@uz/contract/summaries'

import {Refusal} from '#modules/bridge/main'
import {ModelPicker, useModelPick} from '#modules/models/main'
import {useSettings} from '#modules/settings/main'
import {Button} from '#shadcn/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#shadcn/ui/dialog'
import {useState} from 'react'

import {readsLine} from '../parts-line'
import {summaryReReadNote} from '../re-read-note'
import {
  useStartDiscards,
  useStartSummary,
} from '../summary-panel/use-summary-panel'
import {useSummaryPlan} from '../use-summary-plan'

interface SummaryDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  treeId: string
  target: SummaryTarget
  titleOf: () => string
}

export function SummaryDialog({
  open,
  onOpenChange,
  ...form
}: SummaryDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {form.target.kind === 'thread'
              ? 'Summarize up to here'
              : 'Summarize this Tree'}
          </DialogTitle>
        </DialogHeader>
        <SummaryForm {...form} onStarted={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}

function SummaryForm({
  treeId,
  target,
  titleOf,
  onStarted,
}: Omit<SummaryDialogProps, 'open' | 'onOpenChange'> & {
  onStarted: () => void
}) {
  const [picked, setPicked] = useState<WantedModel | null>(null)
  const start = useStartSummary()
  const discards = useStartDiscards()
  const reReadNote = useSettings(settings => settings.reReadNote)

  const first = useSummaryPlan({treeId, target, model: null})

  const plan = useSummaryPlan({
    treeId,
    target,
    model: picked && {provider: picked.provider, model: picked.model},
  })

  const planned = first.data && {...first.data.model, entry: null}
  const model = picked ?? planned ?? null
  const pick = useModelPick(model, null)
  const note = reReadNote && plan.data && summaryReReadNote(target, plan.data)

  return (
    <div className="flex flex-col gap-3 text-sm">
      {first.data && (
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground">Model</span>
          <ModelPicker
            pick={pick}
            onPick={setPicked}
            className="h-8 max-w-none flex-1 border-input px-2.5"
          />
        </div>
      )}
      {plan.isError ? (
        <Refusal error={plan.error.message} />
      ) : (
        plan.data && (
          <p className="text-muted-foreground">{readsLine(plan.data)}</p>
        )
      )}
      {note && (
        <p role="note" className="text-xs text-muted-foreground">
          {note}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Made outside the Tree. The AI in this Tree never sees it. Edit the
        Summary prompt in Settings → Chat.
      </p>
      {discards && (
        <p className="text-xs">
          The open Summary hasn’t been copied or saved, and will be discarded.
        </p>
      )}
      <DialogFooter>
        <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
        <Button
          disabled={!plan.isSuccess || model === null}
          onClick={() => {
            if (model === null) return

            start({
              treeId,
              target,
              model: {provider: model.provider, model: model.model},
              modelName: pick.selected?.name ?? model.model,
              title: titleOf(),
            })
            onStarted()
          }}
        >
          {discards ? 'Discard and summarize' : 'Summarize'}
        </Button>
      </DialogFooter>
    </div>
  )
}
