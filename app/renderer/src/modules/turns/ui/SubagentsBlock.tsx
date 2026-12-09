import type {SubagentRow} from '../subagents'
import type {ProviderId} from '@uz/contract/providers'
import type {
  ReplyPart,
  Subagent,
  SubagentStatus,
  SubagentSteps,
} from '@uz/contract/turns'

import {ReplyMarkdown} from '#modules/markdown/main'
import {useModelName} from '#modules/models/main'
import {Badge} from '#shadcn/ui/badge'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#shadcn/ui/collapsible'
import {cn} from 'cn'
import {ChevronRightIcon} from 'lucide-react'
import {Fragment} from 'react'

import {formatTokens} from '../format-tokens'
import {subagentRows} from '../subagents'
import {useSubagentSteps} from '../use-live-reply'
import {ToolCallView} from './ToolCallView'

/** Held by the caller, so the canvas's chip can open it from outside. */
export interface SubagentsOpen {
  open: boolean
  onOpenChange: (open: boolean) => void
}

const STATUS_WORDS: Record<SubagentStatus, string> = {
  running: 'running',
  complete: 'done',
  stopped: 'stopped',
  failed: 'failed',
}

const TRIGGER =
  'flex w-full cursor-pointer items-center gap-1.5 text-left select-none'

function Chevron({group}: {group: 'subagents' | 'subagent' | 'steps'}) {
  return (
    <ChevronRightIcon
      className={cn(
        'size-3 shrink-0 transition-transform',
        group === 'subagents' &&
          'group-aria-expanded/subagents-trigger:rotate-90',
        group === 'subagent' &&
          'group-aria-expanded/subagent-trigger:rotate-90',
        group === 'steps' && 'group-aria-expanded/steps-trigger:rotate-90'
      )}
    />
  )
}

function ModelPill({provider, model}: {provider: ProviderId; model: string}) {
  const name = useModelName(provider, model)

  return (
    <Badge variant="outline" className="font-normal text-muted-foreground">
      {name}
    </Badge>
  )
}

function Result({subagent}: {subagent: Subagent}) {
  if (subagent.result !== null)
    return <ReplyMarkdown text={subagent.result} streaming={false} />

  return (
    <p className="text-xs text-muted-foreground">
      {subagent.status === 'running' ? 'Still working…' : 'No result.'}
    </p>
  )
}

function Steps({steps, running}: {steps: ReplyPart[]; running: boolean}) {
  return (
    <Collapsible className="flex flex-col gap-1">
      <CollapsibleTrigger
        className={cn(
          TRIGGER,
          'group/steps-trigger w-fit text-xs text-muted-foreground'
        )}
      >
        <Chevron group="steps" />
        Show steps
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-2 border-l border-border pl-3">
        {steps.map((part, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- steps only ever append, so positions are stable
          <Fragment key={index}>
            {part.type === 'text' ? (
              <ReplyMarkdown
                text={part.text}
                streaming={running && index === steps.length - 1}
              />
            ) : (
              <ToolCallView part={part} streaming={running} />
            )}
          </Fragment>
        ))}
      </CollapsibleContent>
    </Collapsible>
  )
}

function Row({
  row,
  provider,
  steps,
}: {
  row: SubagentRow
  provider: ProviderId
  steps: SubagentSteps
}) {
  const {subagent, name, started} = row
  const own = steps[subagent.id] ?? []

  return (
    <li className="flex flex-col gap-1">
      <Collapsible className="flex flex-col gap-1">
        <CollapsibleTrigger className={cn(TRIGGER, 'group/subagent-trigger')}>
          <Chevron group="subagent" />
          <span className="min-w-0 truncate text-foreground">{name}</span>
          {subagent.model !== null && (
            <ModelPill provider={provider} model={subagent.model} />
          )}
          <span
            className={cn(
              'shrink-0 text-muted-foreground',
              subagent.status === 'failed' && 'text-destructive'
            )}
          >
            {STATUS_WORDS[subagent.status]}
          </span>
          {subagent.tokens !== null && (
            <span className="shrink-0 text-muted-foreground tabular-nums">
              {formatTokens(subagent.tokens)} tokens
            </span>
          )}
        </CollapsibleTrigger>
        <CollapsibleContent className="flex flex-col gap-2 pl-4.5">
          <Result subagent={subagent} />
          {own.length > 0 && (
            <Steps steps={own} running={subagent.status === 'running'} />
          )}
        </CollapsibleContent>
      </Collapsible>
      {started.length > 0 && (
        <RowList
          rows={started}
          provider={provider}
          steps={steps}
          className="ml-1.5 border-l border-border pl-3"
        />
      )}
    </li>
  )
}

function RowList({
  rows,
  provider,
  steps,
  className,
}: {
  rows: SubagentRow[]
  provider: ProviderId
  steps: SubagentSteps
  className?: string
}) {
  return (
    <ul className={cn('flex flex-col gap-1', className)}>
      {rows.map(row => (
        <Row
          key={row.subagent.id}
          row={row}
          provider={provider}
          steps={steps}
        />
      ))}
    </ul>
  )
}

export function SubagentsBlock({
  replyId,
  provider,
  subagents,
  open,
}: {
  replyId: string
  provider: ProviderId
  subagents: Subagent[]
  open?: SubagentsOpen
}) {
  const steps = useSubagentSteps(replyId)

  return (
    <Collapsible
      open={open?.open}
      onOpenChange={next => open?.onOpenChange(next)}
      className="flex flex-col gap-2 rounded-md bg-muted/50 px-2 py-1 text-xs"
    >
      <CollapsibleTrigger
        className={cn(
          TRIGGER,
          'group/subagents-trigger gap-1 text-muted-foreground'
        )}
      >
        <Chevron group="subagents" />
        Subagents
      </CollapsibleTrigger>
      <CollapsibleContent>
        <RowList
          rows={subagentRows(subagents)}
          provider={provider}
          steps={steps}
          className="pb-1"
        />
      </CollapsibleContent>
    </Collapsible>
  )
}
