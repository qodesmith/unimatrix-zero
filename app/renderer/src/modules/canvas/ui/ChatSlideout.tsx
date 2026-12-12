import type {Prompt, Reply} from '@uz/contract/turns'
import type {Ref} from 'react'

import {FailedChip, ReplyView, UserEdit, useReply} from '#modules/turns/main'
import {Bubble, BubbleContent} from '#shadcn/ui/bubble'
import {Message, MessageContent} from '#shadcn/ui/message'
import {Sheet, SheetContent} from '#shadcn/ui/sheet'
import {cn} from 'cn'
import {Maximize2Icon, Minimize2Icon, XIcon} from 'lucide-react'
import {useEffect, useLayoutEffect, useRef, useState} from 'react'

import {atBottom} from '../at-bottom'
import {useCanvas} from '../canvas-context'
import {filePreviewOpen} from '../dialog-open'
import {EMPTY_DRAFT} from '../drafts'
import {pathTo} from '../tree'
import {CopyButton, ReplyCopyButton} from './CopyButton'
import {PromptInput} from './PromptInput'
import {ReplyHeader} from './ReplyHeader'
import {ReplyMenu} from './ReplyMenu'
import {SentAttachments} from './SentAttachments'
import {TooltipButton} from './TooltipButton'

interface ChatSlideoutProps {
  container: HTMLElement | null
  end: Reply
  scrollToTurnId: string
  open: boolean
  onClose: () => void
  onClosed: () => void
  onFocus: (replyId: string) => void
  onSent: (replyId: string, parentReplyId: string | null) => void
}

const SCROLL_MARGIN = 12

export function ChatSlideout({
  container,
  end,
  scrollToTurnId,
  open,
  onClose,
  onClosed,
  onFocus,
  onSent,
}: ChatSlideoutProps) {
  const {index} = useCanvas()
  const [full, setFull] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  // The portal draws the body a render after the slideout mounts.
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const content = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const pinned = useRef(true)

  const {status} = useReply(end)
  const failed = status === 'failed'
  const thread = pathTo(index, end.id)

  // A failed Reply shows only as a chip, its Prompt back in an Input.
  const shown = failed ? thread.slice(0, -2) : thread

  const inputAt = failed
    ? (index.promptById.get(end.promptId)?.parentReplyId ?? null)
    : end.id

  const sendsFrom = inputAt === null ? undefined : index.replyById.get(inputAt)

  function inFieldElsewhere({target}: Event) {
    return (
      target instanceof Element &&
      target.matches('input, textarea') &&
      !panel.current?.contains(target)
    )
  }

  function returnFocus() {
    const {activeElement} = document

    // The closing panel is inert, which drops focus to the body: count the body as the slideout's.
    const elsewhere =
      activeElement !== document.body &&
      !activeElement?.closest('[data-slideout]')

    return elsewhere ? false : (opener.current ?? false)
  }

  useLayoutEffect(() => {
    const turn = scroller?.querySelector(`[data-chat-turn="${scrollToTurnId}"]`)

    if (!open || !scroller || !turn) return

    scroller.scrollBy({
      top:
        turn.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top -
        SCROLL_MARGIN,
    })
    pinned.current = atBottom(scroller)

    const {activeElement} = document

    if (
      activeElement instanceof HTMLElement &&
      activeElement !== document.body &&
      !panel.current?.contains(activeElement)
    ) {
      opener.current = activeElement
    }

    input.current?.focus({preventScroll: true})
  }, [open, scrollToTurnId, scroller])

  useEffect(() => {
    const inner = content.current

    if (!scroller || !inner) return undefined

    const observer = new ResizeObserver(() => {
      if (pinned.current) scroller.scrollTop = scroller.scrollHeight
    })

    observer.observe(scroller)
    observer.observe(inner)

    return () => observer.disconnect()
  }, [scroller])

  return (
    <Sheet
      open={open}
      modal={false}
      disablePointerDismissal
      onOpenChange={(next, details) => {
        if (next) return

        // Esc that a stop took, or Esc in a field elsewhere like a Tree's name, isn't the slideout's.
        if (
          details.reason === 'escape-key' &&
          (details.event.defaultPrevented || inFieldElsewhere(details.event))
        ) {
          details.cancel()

          return
        }

        if (details.reason === 'escape-key' && filePreviewOpen()) {
          details.cancel()
          details.allowPropagation()

          return
        }

        onClose()
      }}
      onOpenChangeComplete={opened => {
        if (!opened) onClosed()
      }}
    >
      <SheetContent
        ref={panel}
        container={container}
        overlay={false}
        showCloseButton={false}
        initialFocus={false}
        finalFocus={returnFocus}
        aria-label="Chat"
        inert={!open}
        data-slideout=""
        // Base UI plays no enter for a popup that mounts open, so `starting:` slides it in.
        className={cn(
          'absolute z-10 max-w-full gap-0 bg-background bg-clip-border text-base text-foreground transition-[translate,opacity,width,box-shadow] data-[side=right]:sm:max-w-full starting:translate-x-[2.5rem] starting:opacity-0',
          full
            ? 'shadow-none data-[side=right]:w-full data-[side=right]:border-l-0'
            : 'shadow-xl data-[side=right]:w-110'
        )}
      >
        <header className="flex shrink-0 items-center justify-between border-b border-border px-4 py-2">
          <h2 className="text-xs text-muted-foreground">Thread</h2>
          <div className="flex gap-1">
            <TooltipButton
              label={full ? 'Exit full screen' : 'Full screen'}
              className="size-7"
              onClick={() => setFull(!full)}
            >
              {full ? <Minimize2Icon /> : <Maximize2Icon />}
            </TooltipButton>
            <TooltipButton label="Close" className="size-7" onClick={onClose}>
              <XIcon />
            </TooltipButton>
          </div>
        </header>
        <div
          ref={setScroller}
          onScroll={event => {
            pinned.current = atBottom(event.currentTarget)
          }}
          className="min-h-0 flex-1 overflow-y-auto px-4 py-4"
        >
          <div ref={content} className="mx-auto flex max-w-180 flex-col gap-3">
            {shown.map(turnId => (
              <ChatTurn key={turnId} turnId={turnId} threadEnd={sendsFrom} />
            ))}
            {failed && (
              <div data-chat-turn={end.id}>
                <FailedChip reply={end} />
              </div>
            )}
          </div>
        </div>
        <ChatInput
          ref={input}
          parentReplyId={inputAt}
          onFocus={() => onFocus(inputAt ?? end.id)}
          onSent={sent => onSent(sent, inputAt)}
        />
      </SheetContent>
    </Sheet>
  )
}

const CHAT_COPY =
  'size-6 text-muted-foreground opacity-0 transition-opacity group-hover/message:opacity-100 focus-visible:opacity-100'

function ChatTurn({turnId, threadEnd}: {turnId: string; threadEnd?: Reply}) {
  const {index} = useCanvas()
  const prompt = index.promptById.get(turnId)
  const reply = index.replyById.get(turnId)

  if (prompt) return <ChatPrompt prompt={prompt} threadEnd={threadEnd} />

  return reply ? <ChatReply reply={reply} /> : null
}

function ChatPrompt({prompt, threadEnd}: {prompt: Prompt; threadEnd?: Reply}) {
  return (
    <Message align="end" data-chat-turn={prompt.id}>
      <MessageContent>
        <Bubble variant="prompt" align="end" className="max-w-[85%]">
          <BubbleContent className="rounded-2xl rounded-br-md px-3.5 whitespace-pre-wrap">
            <CopyButton
              text={prompt.text}
              className={cn(CHAT_COPY, 'float-right -mt-0.5 -mr-2 ml-2')}
            />
            <UserEdit
              prompt={prompt}
              className={cn(
                (prompt.attachments.length > 0 || prompt.text !== '') && 'mb-2'
              )}
            />
            <SentAttachments
              prompt={prompt}
              threadEnd={threadEnd}
              className={cn('justify-end', prompt.text !== '' && 'mb-2')}
            />
            {prompt.text}
          </BubbleContent>
        </Bubble>
      </MessageContent>
    </Message>
  )
}

function ChatReply({reply}: {reply: Reply}) {
  const {status} = useReply(reply)
  const {subagentsOpenReplyIds, setSubagentsOpen} = useCanvas()

  return (
    <Message data-chat-turn={reply.id}>
      <MessageContent>
        <Bubble
          variant="card"
          className={cn(
            'w-full max-w-full',
            status === 'streaming' &&
              '*:data-[slot=bubble-content]:border-primary/50'
          )}
        >
          <BubbleContent className="relative w-full rounded-2xl rounded-bl-md px-3.5">
            <ReplyHeader reply={reply} className="-mr-1.5 mb-2" />
            <div className="isolate">
              <ReplyView
                reply={reply}
                writtenBy={false}
                subagentsBlock={{
                  open: subagentsOpenReplyIds.has(reply.id),
                  onOpenChange: open => setSubagentsOpen(reply.id, open),
                }}
              />
            </div>
            <footer className="-mr-2 flex justify-end empty:hidden">
              <ReplyCopyButton
                reply={reply}
                className="size-6 text-muted-foreground"
              />
              <ReplyMenu
                reply={reply}
                className="size-6 text-muted-foreground"
              />
            </footer>
          </BubbleContent>
        </Bubble>
      </MessageContent>
    </Message>
  )
}

interface ChatInputProps {
  ref: Ref<HTMLTextAreaElement>
  parentReplyId: string | null
  onFocus: () => void
  onSent: (replyId: string) => void
}

function ChatInput({ref, parentReplyId, onFocus, onSent}: ChatInputProps) {
  const {treeId, index, drafts, setDraft} = useCanvas()

  const attached =
    parentReplyId === null ? null : index.replyById.get(parentReplyId)

  const live = useReply(attached ?? null)
  const streaming = live?.status === 'streaming'

  return (
    <footer className="shrink-0 border-t border-border">
      <div className="mx-auto box-content max-w-180 px-4 py-3">
        <PromptInput
          key={parentReplyId ?? 'root'}
          ref={ref}
          treeId={treeId}
          parentReplyId={parentReplyId}
          canSend={!streaming}
          stopReplyId={
            streaming && parentReplyId !== null ? parentReplyId : undefined
          }
          onFocus={onFocus}
          onSent={onSent}
          draft={drafts.get(parentReplyId) ?? EMPTY_DRAFT}
          onDraftChange={draft => setDraft(parentReplyId, draft)}
        />
      </div>
    </footer>
  )
}
