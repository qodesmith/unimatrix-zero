import type {AdminAskItem} from '../live-admin-asks'
import type {ApprovalItem} from '../live-approvals'
import type {ThinkingBlock, Wait} from '../live-replies'
import type {SubagentsOpen} from './SubagentsBlock'
import type {ProviderId} from '@uz/contract/providers'
import type {Reply, ReplyStatus, RunFailure, Subagent} from '@uz/contract/turns'

import {ProviderMark} from '#modules/connections/main'
import {ReplyMarkdown} from '#modules/markdown/main'
import {useModelName} from '#modules/models/main'
import {useOnline} from '#modules/online/main'
import {Badge} from '#shadcn/ui/badge'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#shadcn/ui/collapsible'
import {Marker, MarkerContent} from '#shadcn/ui/marker'
import {subagentsPlace} from '@uz/contract/turns'
import {ChevronRightIcon} from 'lucide-react'
import {Fragment} from 'react'

import {
  useAdminAsks,
  useApprovals,
  useAwaitingAnswer,
  useReply,
  useThinking,
  useWaiting,
} from '../use-live-reply'
import {AdminAskView} from './AdminAskView'
import {ApprovalView} from './ApprovalView'
import {ChangedFiles} from './ChangedFiles'
import {stoppedLine} from './failure-words'
import {SubagentsBlock} from './SubagentsBlock'
import {ToolCallView} from './ToolCallView'

type Aside =
  | {kind: 'thinking'; at: number; key: string; block: ThinkingBlock}
  | {kind: 'approval'; at: number; key: string; item: ApprovalItem}
  | {kind: 'admin-ask'; at: number; key: string; ask: AdminAskItem}

function asidesBefore(
  part: number,
  blocks: ThinkingBlock[],
  approvals: ApprovalItem[],
  adminAsks: AdminAskItem[]
): Aside[] {
  return [
    ...blocks.flatMap((block, index): Aside[] =>
      block.beforePart === part
        ? [
            {
              kind: 'thinking',
              at: block.startedAt,
              key: `thinking-${index}`,
              block,
            },
          ]
        : []
    ),
    ...approvals.flatMap((item): Aside[] =>
      item.beforePart === part
        ? [
            {
              kind: 'approval',
              at: item.arrivedAt,
              key: `${item.kind}-${item.id}`,
              item,
            },
          ]
        : []
    ),
    ...adminAsks.flatMap((ask): Aside[] =>
      ask.beforePart === part
        ? [
            {
              kind: 'admin-ask',
              at: ask.arrivedAt,
              key: `admin-ask-${ask.id}`,
              ask,
            },
          ]
        : []
    ),
  ].toSorted((a, b) => a.at - b.at)
}

function AsideView({
  reply,
  subagents,
  aside,
}: {
  reply: Reply
  subagents: Subagent[]
  aside: Aside
}) {
  const at = {treeId: reply.treeId, replyId: reply.id}

  switch (aside.kind) {
    case 'thinking':
      return <ThinkingBlockView block={aside.block} />
    case 'approval':
      return <ApprovalView {...at} subagents={subagents} item={aside.item} />
    case 'admin-ask':
      return <AdminAskView {...at} ask={aside.ask} />
    default:
      throw new Error('Unknown aside.')
  }
}

export function ReplyView({
  reply,
  writtenBy = true,
  subagentsBlock,
}: {
  reply: Reply
  writtenBy?: boolean
  /**
   * Hidden where the canvas shows a chip instead; left out, it opens on its
   * own.
   */
  subagentsBlock?: SubagentsOpen | 'hidden'
}) {
  const blocks = useThinking(reply.id)
  const approvals = useApprovals(reply.id)
  const adminAsks = useAdminAsks(reply.id)
  const shown = useReply(reply)
  const {status, content, compacted, rebuilt, subagents, failure} = shown
  const streaming = status === 'streaming'
  const place = subagentsPlace(content, subagents)

  function asidesAt(part: number) {
    return asidesBefore(part, blocks, approvals, adminAsks).map(aside => (
      <AsideView
        key={aside.key}
        reply={reply}
        subagents={subagents}
        aside={aside}
      />
    ))
  }

  function blockAt(part: number) {
    if (place?.at !== part || subagentsBlock === 'hidden') return null

    return (
      <SubagentsBlock
        replyId={reply.id}
        provider={reply.provider}
        subagents={subagents}
        open={subagentsBlock}
      />
    )
  }

  return (
    <article
      aria-label="Reply"
      aria-busy={streaming}
      className="flex flex-col gap-2 text-sm"
    >
      {compacted && <CompactionMarker />}
      {writtenBy && <WrittenBy reply={reply} />}
      {rebuilt && (
        <span className="text-xs text-muted-foreground">
          Re-read the whole conversation to go on
        </span>
      )}
      {content.map((part, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- parts only ever append, so positions are stable
        <Fragment key={index}>
          {asidesAt(index)}
          {blockAt(index)}
          {place?.hidden.has(index) ? null : part.type === 'text' ? (
            <ReplyMarkdown
              text={part.text}
              streaming={streaming && index === content.length - 1}
            />
          ) : (
            <ToolCallView part={part} streaming={streaming} />
          )}
        </Fragment>
      ))}
      {blockAt(content.length)}
      {asidesAt(content.length)}
      {!streaming && <ChangedFiles reply={reply} content={content} />}
      {reply.filesNotSaved && (
        <span className="text-xs text-muted-foreground">
          Files not saved for this Reply.
        </span>
      )}
      {streaming && <StreamingLine replyId={reply.id} />}
      <StatusLine status={status} failure={failure} provider={reply.provider} />
    </article>
  )
}

function CompactionMarker() {
  return (
    <Marker
      variant="separator"
      className="text-xs before:min-w-6 after:min-w-6"
    >
      <MarkerContent className="text-balance group-data-[variant=separator]/marker:flex-initial">
        Compacted here. The AI remembers earlier Turns from a summary.
      </MarkerContent>
    </Marker>
  )
}

export function WrittenBy({reply}: {reply: Reply}) {
  const name = useModelName(reply.provider, reply.model)

  return (
    <div className="flex items-center gap-1.5 text-muted-foreground">
      <ProviderMark provider={reply.provider} />
      <Badge variant="outline" className="font-normal text-muted-foreground">
        {name}
      </Badge>
    </div>
  )
}

const WAIT_LABELS: Record<Wait, string> = {
  busy: 'Busy, retrying…',
  reconnecting: 'Reconnecting…',
}

function streamingLabel(
  online: boolean,
  wait: Wait | undefined,
  awaitingAnswer: boolean
) {
  if (!online) return 'Offline · waiting for the connection'

  if (awaitingAnswer) return 'Waiting for you'

  return wait ? WAIT_LABELS[wait] : 'Writing…'
}

function StreamingLine({replyId}: {replyId: string}) {
  const label = streamingLabel(
    useOnline(),
    useWaiting(replyId),
    useAwaitingAnswer(replyId)
  )

  return <span className="text-xs text-muted-foreground">{label}</span>
}

function StatusLine({
  status,
  failure,
  provider,
}: {
  status: ReplyStatus
  failure: RunFailure | null
  provider: ProviderId
}) {
  if (status === 'stopped' || status === 'interrupted') {
    return (
      <span className="text-xs text-muted-foreground">
        {status === 'stopped'
          ? stoppedLine(failure, provider)
          : 'Interrupted when the app quit'}
      </span>
    )
  }

  return null
}

function describeDuration(ms: number) {
  if (ms < 1000) return 'under a second'

  if (ms < 60_000) return `${Math.round(ms / 1000)}s`

  return `${Math.round(ms / 60_000)}m`
}

function ThinkingBlockView({block}: {block: ThinkingBlock}) {
  const {text, startedAt, endedAt} = block

  return (
    <Collapsible className="rounded-md bg-muted/50 px-2 py-1 text-xs text-muted-foreground">
      <CollapsibleTrigger className="group/thinking-trigger flex w-full cursor-pointer items-center gap-1 text-left select-none">
        <ChevronRightIcon className="size-3 shrink-0 transition-transform group-aria-expanded/thinking-trigger:rotate-90" />
        {endedAt === null
          ? 'Thinking…'
          : `Thought for ${describeDuration(endedAt - startedAt)}`}
      </CollapsibleTrigger>
      <CollapsibleContent keepMounted>
        <p className="mt-1 whitespace-pre-wrap">{text}</p>
      </CollapsibleContent>
    </Collapsible>
  )
}
