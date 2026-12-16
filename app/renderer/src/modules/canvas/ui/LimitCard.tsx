import type {ModelPick, SelectedModel, WantedModel} from '#modules/models/main'
import type {ReactNode} from 'react'

import {ModelPicker, useOffer} from '#modules/models/main'
import {useLimitNotice} from '#modules/usage/main'
import {Alert, AlertDescription} from '#shadcn/ui/alert'
import {Button} from '#shadcn/ui/button'
import {useRef} from 'react'

import {StopButton} from './StopButton'

interface LimitCardProps {
  treeId: string
  stopReplyId: string | undefined
  picked: SelectedModel | null
  pick: ModelPick
  onPick: (picked: WantedModel) => void
  children: ReactNode
}

/**
 * Stands in for the Input's text box and Send while a full Usage window limits
 * the picked Model. Picking only switches the Model, so the draft waits behind
 * it.
 */
export function LimitCard({
  treeId,
  stopReplyId,
  picked,
  pick,
  onPick,
  children,
}: LimitCardProps): ReactNode {
  const notice = useLimitNotice(picked)
  const offer = useOffer(notice === null ? null : (picked?.provider ?? null))
  const buttons = useRef<HTMLDivElement>(null)

  if (notice === null) return children

  return (
    <Alert variant="destructive" className="border-destructive">
      <AlertDescription className="flex flex-col gap-2 text-destructive">
        <p>{notice}</p>
        <div ref={buttons} className="flex items-center justify-end gap-1">
          {offer && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                onPick({
                  provider: offer.provider,
                  model: offer.model,
                  entry: offer.entry,
                })
              }
            >
              Continue with {offer.name}
            </Button>
          )}
          <ModelPicker pick={pick} onPick={onPick} />
          {stopReplyId !== undefined && (
            <StopButton
              treeId={treeId}
              replyId={stopReplyId}
              variant="default"
              onGoneWithFocus={() =>
                buttons.current
                  ?.querySelector<HTMLElement>('[aria-label="Model"]')
                  ?.focus()
              }
            />
          )}
        </div>
      </AlertDescription>
    </Alert>
  )
}
