import type {ReplyPart} from '@uz/contract/turns'

import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceLine,
  TraceTitle,
} from '#shadcn/ui/trace'
import {cn} from 'cn'

import {notVersionedPaths} from '../not-versioned'
import {NotVersionedMark} from './NotVersionedMark'

type ToolCall = Extract<ReplyPart, {type: 'tool-call'}>

function prettyArgs(args: string) {
  try {
    return JSON.stringify(JSON.parse(args), null, 2)
  } catch {
    return args
  }
}

const TOOL_PROGRESS = {
  running: {label: 'running…', status: 'running'},
  cutOff: {label: 'cut off', status: undefined},
  failed: {label: 'failed', status: 'error'},
  done: {label: 'done', status: undefined},
} as const

function toolProgress(result: ToolCall['result'], streaming: boolean) {
  if (result === null) return streaming ? 'running' : 'cutOff'

  return result.isError ? 'failed' : 'done'
}

export function ToolCallView({
  part,
  streaming,
}: {
  part: ToolCall
  streaming: boolean
}) {
  const {toolName, args, result} = part
  const progress = toolProgress(result, streaming)

  return (
    <Trace
      role="group"
      aria-label={`Tool call ${toolName}`}
      className="w-auto max-w-full self-start text-xs"
    >
      <TraceCollapsible>
        <div className="flex min-w-0 items-center gap-2 text-muted-foreground">
          <TraceCollapsibleTrigger>
            <TraceLine
              status={TOOL_PROGRESS[progress].status}
              className="text-xs"
            >
              <TraceTitle className="font-medium">{toolName}</TraceTitle>
              <TraceDescription>
                {TOOL_PROGRESS[progress].label}
              </TraceDescription>
            </TraceLine>
          </TraceCollapsibleTrigger>
          {notVersionedPaths(part).length > 0 && <NotVersionedMark />}
        </div>
        <TraceCollapsibleContent>
          <dl className="flex flex-col gap-1">
            <dt>Arguments</dt>
            <dd className="text-foreground">
              <pre className="overflow-x-auto whitespace-pre-wrap">
                {prettyArgs(args)}
              </pre>
            </dd>
            {result && (
              <>
                <dt>Result</dt>
                <dd className="text-foreground">
                  <pre
                    className={cn(
                      'overflow-x-auto whitespace-pre-wrap',
                      result.isError && 'text-destructive'
                    )}
                  >
                    {result.content}
                  </pre>
                </dd>
              </>
            )}
          </dl>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  )
}
