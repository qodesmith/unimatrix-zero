import type {PartsRead, SummaryPanelState} from '../summary-panel/machine'

import {Refusal} from '#modules/bridge/main'
import {useCopy} from '#modules/clipboard/main'
import {ReplyMarkdown} from '#modules/markdown/main'
import {Button} from '#shadcn/ui/button'
import {Card} from '#shadcn/ui/card'
import {Kbd} from '#shadcn/ui/kbd'
import {Progress} from '#shadcn/ui/progress'
import {useMutation} from '@tanstack/react-query'
import {useEffect, useId, useState} from 'react'

import {partsLine} from '../parts-line'
import {asksToDiscard} from '../summary-panel/machine'
import {useSummaryPanel} from '../summary-panel/use-summary-panel'

type Open = Exclude<SummaryPanelState, {status: 'closed'}>

type Panel = ReturnType<typeof useSummaryPanel>

/** A modal dialog, a menu or a list that is open owns Esc. */
function escapeTakenElsewhere(event: KeyboardEvent) {
  return (
    event.defaultPrevented ||
    document.querySelector(
      '[role="dialog"][data-open]:not([data-slideout]), [role="alertdialog"][data-open], [role="menu"][data-open], [data-open] > [role="listbox"]'
    ) !== null
  )
}

/**
 * Takes Esc in the capture phase, marking it handled so the slideout stays
 * open. The canvas leaves Esc alone while `data-summary-running` is on the
 * page, so a streaming Reply keeps going whichever listener runs first.
 */
function useEscapeStops(running: boolean, stop: () => void) {
  useEffect(() => {
    if (!running) return undefined

    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || escapeTakenElsewhere(event)) return

      event.preventDefault()
      stop()
    }

    globalThis.addEventListener('keydown', onKeyDown, true)

    return () => globalThis.removeEventListener('keydown', onKeyDown, true)
  }, [running, stop])
}

export function SummaryPanel() {
  const panel = useSummaryPanel()
  const {state} = panel

  useEscapeStops(state.status === 'running', panel.stop)

  if (state.status === 'closed') return null

  return <OpenPanel key={state.run.summaryId} state={state} panel={panel} />
}

function OpenPanel({state, panel}: {state: Open; panel: Panel}) {
  const titleId = useId()
  const [asking, setAsking] = useState(false)
  const {run} = state

  return (
    <Card
      role="region"
      aria-labelledby={titleId}
      data-summary-running={state.status === 'running' ? '' : undefined}
      className="absolute right-4 bottom-4 z-40 max-h-[70%] w-105 max-w-[calc(100%-2rem)] gap-0 py-0 shadow-lg"
    >
      <header className="flex items-center gap-2 border-b px-4 py-2.5">
        <h2 id={titleId} className="min-w-0 flex-1 truncate font-medium">
          {run.title}
        </h2>
        <span className="shrink-0 text-xs text-muted-foreground">
          {run.modelName}
        </span>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3">
        <Body state={state} />
      </div>
      <footer className="flex flex-wrap items-center gap-2 border-t px-4 py-2.5">
        {asking && asksToDiscard(state) ? (
          <>
            <span className="flex-1">Discard this summary?</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setAsking(false)}
            >
              Keep
            </Button>
            <Button variant="destructive" size="sm" onClick={panel.close}>
              Discard
            </Button>
          </>
        ) : (
          <>
            <Actions state={state} panel={panel} />
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto"
              onClick={() => {
                if (asksToDiscard(state)) setAsking(true)
                else panel.close()
              }}
            >
              Close
            </Button>
          </>
        )}
      </footer>
    </Card>
  )
}

function Body({state}: {state: Open}) {
  switch (state.status) {
    case 'failed':
      return <Refusal error={state.message} />
    case 'running':
      return (
        <>
          {state.progress && state.progress.parts > 1 && (
            <PartsProgress progress={state.progress} />
          )}
          {state.text === '' ? (
            <p className="text-muted-foreground">Reading…</p>
          ) : (
            <ReplyMarkdown text={state.text} streaming />
          )}
        </>
      )
    case 'complete':
    case 'stopped':
      return (
        <>
          <ReplyMarkdown text={state.text} streaming={false} />
          {state.status === 'stopped' && (
            <p className="text-xs text-muted-foreground">
              Stopped. What’s here is kept until you close it.
            </p>
          )}
        </>
      )
    default:
      throw new Error('Unknown Summary panel state.')
  }
}

function PartsProgress({progress}: {progress: PartsRead}) {
  const {read, parts, combining} = progress

  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground">
      <Progress
        aria-label="Parts read"
        value={combining ? 100 : (read / parts) * 100}
        className="flex-1"
      />
      <span className="shrink-0">{partsLine(progress)}</span>
    </div>
  )
}

function Actions({state, panel}: {state: Open; panel: Panel}) {
  switch (state.status) {
    case 'running':
      return (
        <Button variant="outline" size="sm" onClick={panel.stop}>
          Stop <Kbd>Esc</Kbd>
        </Button>
      )
    case 'failed':
      return (
        <Button variant="outline" size="sm" onClick={panel.retry}>
          Retry
        </Button>
      )
    case 'complete':
    case 'stopped':
      return <KeepActions text={state.text} panel={panel} />
    default:
      throw new Error('Unknown Summary panel state.')
  }
}

function KeepActions({text, panel}: {text: string; panel: Panel}) {
  const {copied, copy} = useCopy()
  const save = useMutation({mutationFn: panel.save})

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          copy(text)
          panel.kept()
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </Button>
      <Button
        variant="outline"
        size="sm"
        disabled={save.isPending}
        onClick={() => save.mutate()}
      >
        Save as Markdown…
      </Button>
      {save.error && (
        <div className="order-last basis-full">
          <Refusal error={save.error.message} />
        </div>
      )}
    </>
  )
}
