import type {Stem, TurnNode} from '../flow-nodes'
import type {Prompt, Reply} from '@uz/contract/turns'
import type {NodeProps} from '@xyflow/react'

import {useSettings} from '#modules/settings/main'
import {FailedChip, UserEdit, useReplyStatus} from '#modules/turns/main'
import {Card} from '#shadcn/ui/card'
import {Handle, Position, useNodeId, useStore} from '@xyflow/react'
import {cn} from 'cn'
import {useEffect, useRef, useState} from 'react'

import {useCanvas} from '../canvas-context'
import {TURN_WIDTH} from '../canvas-layout'
import {useDraft, useHoldsPrompt} from '../drafts-store'
import {CappedText} from './CappedText'
import {FoldedStack} from './ForkPill'
import {PromptBox} from './PromptBox'
import {PromptInput} from './PromptInput'
import {ReplyBody} from './ReplyBody'
import {SentAttachments} from './SentAttachments'

const hiddenHandle = 'size-0! min-h-0! min-w-0! border-0! opacity-0!'

function PromptText({prompt}: {prompt: Prompt}) {
  const {limitTurnHeight, expandedTurnIds, toggleExpanded} = useCanvas()

  return (
    <>
      <UserEdit
        prompt={prompt}
        className={cn(
          (prompt.attachments.length > 0 || prompt.text !== '') && 'mb-2'
        )}
      />
      <SentAttachments
        prompt={prompt}
        className={cn(prompt.text !== '' && 'mb-2')}
      />
      {prompt.text !== '' && (
        <CappedText
          limit={limitTurnHeight}
          maxHeightClass="max-h-32"
          expanded={expandedTurnIds.has(prompt.id)}
          onToggle={() => toggleExpanded(prompt.id)}
        >
          <p className="text-sm whitespace-pre-wrap">{prompt.text}</p>
        </CappedText>
      )}
    </>
  )
}

type InputState = 'none' | 'hidden' | 'revealed'

function useInputState(reply: Reply | null, hovered: boolean): InputState {
  const {activeReplyId} = useCanvas()
  const status = useReplyStatus(reply)
  const holdsDraft = useHoldsPrompt(reply?.id ?? null)

  if (!reply || status === 'failed') return 'none'

  return activeReplyId === reply.id || holdsDraft || hovered
    ? 'revealed'
    : 'hidden'
}

/** A box stays hidden, and takes no focus, until React Flow measures it. */
function useMeasured() {
  const nodeId = useNodeId()

  return useStore(
    ({nodeLookup}) =>
      nodeId !== null && nodeLookup.get(nodeId)?.measured.width !== undefined
  )
}

/**
 * Slid up behind the box above, not unmounted, so revealing it shifts nothing;
 * it starts a corner's radius inside to fill the corners as they square.
 */
function ReplyInput({
  reply,
  revealed,
  stem = 'none',
}: {
  reply: Reply
  revealed: boolean
  stem?: Stem
}) {
  const {treeId, inputToFocus, onInputFocus, onSent} = useCanvas()
  const {id: replyId} = reply
  const {draft, setDraft} = useDraft(replyId)
  const streaming = useReplyStatus(reply) === 'streaming'
  const textarea = useRef<HTMLTextAreaElement>(null)

  const takesFocus = useMeasured() && inputToFocus === replyId

  useEffect(() => {
    if (takesFocus) textarea.current?.focus({preventScroll: true})
  }, [takesFocus])

  return (
    <div className="relative flow-root">
      {stem !== 'none' && (
        <div
          aria-hidden
          className={cn(
            'absolute inset-y-0 left-1/2 -translate-x-1/2 transition-opacity duration-slide ease-slide motion-reduce:transition-none',
            stem === 'on-thread'
              ? 'w-[2.5px] bg-thread-highlight'
              : 'w-[1.5px] bg-canvas-edge',
            revealed && 'opacity-0',
            'in-[.canvas-switching]:opacity-0 in-[.canvas-switching]:transition-none'
          )}
        />
      )}
      <div className="-mt-3 [clip-path:inset(0_-0.5rem_-1rem)]">
        <div
          data-revealed={revealed}
          className={cn(
            'relative transition-[translate] duration-slide ease-slide motion-reduce:transition-none',
            !revealed && '-translate-y-full focus-within:translate-y-0'
          )}
        >
          <FoldedStack replyId={replyId} />
          <div
            className={cn(
              'relative rounded-b-xl border border-t-0 border-border bg-card px-3.5 pt-5.5 pb-2.5 shadow-sm',
              streaming && 'border-primary/50'
            )}
          >
            <PromptInput
              ref={textarea}
              treeId={treeId}
              parentReplyId={replyId}
              canSend={!streaming}
              onFocus={() => onInputFocus(replyId)}
              onSent={sent => onSent(sent, replyId)}
              draft={draft}
              onDraftChange={setDraft}
            />
          </div>
        </div>
      </div>
    </div>
  )
}

function useHovered() {
  const [hovered, setHovered] = useState(false)

  return {
    hovered,
    hoverProps: {
      onPointerEnter: () => setHovered(true),
      onPointerLeave: () => setHovered(false),
    },
  }
}

/** `text-base` overrides Card's text-sm so text follows the font size Setting. */
function replyFrame(status: Reply['status'], joined: boolean) {
  return cn(
    'relative z-10 gap-0 rounded-xl border border-border py-0 text-base shadow-sm ring-0 transition-[border-radius,border-color] duration-slide ease-slide motion-reduce:transition-none',
    status === 'streaming' && 'border-primary/50',
    joined && 'rounded-b-none border-b-transparent'
  )
}

export function PromptNode({data}: NodeProps<TurnNode>) {
  const {turn} = data

  if (turn.kind !== 'prompt') return null

  return (
    <div style={{width: TURN_WIDTH}}>
      <Handle type="target" position={Position.Top} className={hiddenHandle} />
      <PromptBox
        promptId={turn.prompt.id}
        className="rounded-xl border border-border bg-prompt px-3.5 py-2.5 text-prompt-foreground shadow-sm"
      >
        <PromptText prompt={turn.prompt} />
      </PromptBox>
      <Handle
        type="source"
        position={Position.Bottom}
        className={hiddenHandle}
      />
    </div>
  )
}

export function ReplyNode({data}: NodeProps<TurnNode>) {
  const {turn} = data
  const {hovered, hoverProps} = useHovered()

  const input = useInputState(
    turn.kind === 'reply' ? turn.reply : null,
    hovered
  )

  if (turn.kind !== 'reply') return null

  return (
    <div style={{width: TURN_WIDTH}} {...hoverProps}>
      <Handle type="target" position={Position.Top} className={hiddenHandle} />
      <ReplyTurn reply={turn.reply} joined={input === 'revealed'} />
      {input !== 'none' && (
        <ReplyInput
          reply={turn.reply}
          revealed={input === 'revealed'}
          stem={data.stem}
        />
      )}
      <Handle
        type="source"
        position={Position.Bottom}
        className={hiddenHandle}
      />
    </div>
  )
}

function ReplyTurn({reply, joined}: {reply: Reply; joined: boolean}) {
  const status = useReplyStatus(reply)

  return (
    <div className="relative">
      <FoldedStack replyId={reply.id} />
      <Card
        data-turn={reply.id}
        className={cn('group/reply', replyFrame(status, joined))}
      >
        <ReplyBody reply={reply} />
      </Card>
    </div>
  )
}

export function ExchangeNode({data}: NodeProps<TurnNode>) {
  const {turn} = data
  const {hovered, hoverProps} = useHovered()

  const input = useInputState(
    turn.kind === 'exchange' ? turn.reply : null,
    hovered
  )

  if (turn.kind !== 'exchange') return null

  return (
    <div style={{width: TURN_WIDTH}} {...hoverProps}>
      <Handle type="target" position={Position.Left} className={hiddenHandle} />
      <ExchangeTurns
        prompt={turn.prompt}
        reply={turn.reply}
        joined={input === 'revealed'}
      />
      {turn.reply && input !== 'none' && (
        <ReplyInput reply={turn.reply} revealed={input === 'revealed'} />
      )}
      <Handle
        type="source"
        position={Position.Right}
        className={hiddenHandle}
      />
    </div>
  )
}

function ExchangeTurns({
  prompt,
  reply,
  joined,
}: {
  prompt: Prompt
  reply: Reply | null
  joined: boolean
}) {
  const status = useReplyStatus(reply) ?? 'complete'

  return (
    <div className="relative">
      <FoldedStack replyId={reply?.id ?? null} />
      <Card className={replyFrame(status, joined)}>
        <PromptBox
          promptId={prompt.id}
          className="border-b border-border bg-prompt px-3.5 py-2.5 text-prompt-foreground"
        >
          <PromptText prompt={prompt} />
        </PromptBox>
        {reply && (
          <div data-turn={reply.id} className="group/reply relative">
            <ReplyBody reply={reply} />
          </div>
        )}
      </Card>
    </div>
  )
}

function RootInput({failedReplyId}: {failedReplyId: string}) {
  const {treeId, onInputFocus, onSent} = useCanvas()
  const {draft, setDraft} = useDraft(null)

  return (
    <div data-revealed="true" className="mt-3">
      <PromptInput
        treeId={treeId}
        parentReplyId={null}
        onFocus={() => onInputFocus(failedReplyId)}
        onSent={sent => onSent(sent, null)}
        draft={draft}
        onDraftChange={setDraft}
      />
    </div>
  )
}

export function FailedNode({data}: NodeProps<TurnNode>) {
  const {turn} = data
  const orientation = useSettings(settings => settings.canvasOrientation)
  const vertical = orientation === 'vertical'

  if (turn.kind !== 'failed') return null

  return (
    <div style={{width: TURN_WIDTH}}>
      <Handle
        type="target"
        position={vertical ? Position.Top : Position.Left}
        className={hiddenHandle}
      />
      <FailedChip reply={turn.reply} />
      {turn.prompt.parentReplyId === null && (
        <RootInput failedReplyId={turn.reply.id} />
      )}
      <Handle
        type="source"
        position={vertical ? Position.Bottom : Position.Right}
        className={hiddenHandle}
      />
    </div>
  )
}
