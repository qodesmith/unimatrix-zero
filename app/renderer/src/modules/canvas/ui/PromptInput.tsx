import type {Draft} from '../drafts'
import type {FieldSize} from './PromptField'
import type {Attachment} from '@uz/contract/attachments'
import type {ComponentProps, DragEvent, KeyboardEvent, Ref} from 'react'

import {AttachmentList, useAttachmentAdds} from '#modules/attachments/main'
import {ModelPicker, useModelPick} from '#modules/models/main'
import {useOnline} from '#modules/online/main'
import {PermissionModeLabel, useTreeMode} from '#modules/permissions/main'
import {useSettings} from '#modules/settings/main'
import {WorkInFolderDialog} from '#modules/tree-files/main'
import {useTree} from '#modules/trees/main'
import {InputUsage} from '#modules/usage/main'
import {FieldError} from '#shadcn/ui/field'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
} from '#shadcn/ui/input-group'
import {useEffect, useRef, useState} from 'react'

import {useAttachedReply} from '../canvas-context'
import {EMPTY_DRAFT} from '../drafts'
import {usePromptSend} from '../prompt-send/use-prompt-send'
import {useFolderChip} from '../use-folder-chip'
import {useReReadNote} from '../use-re-read-note'
import {AttachButton} from './AttachButton'
import {LimitCard} from './LimitCard'
import {attachmentsHeldBecause, sendsOn} from './prompt-input'
import {PromptField} from './PromptField'
import {StopButton} from './StopButton'

interface PromptInputProps {
  treeId: string
  parentReplyId: string | null
  onFocus?: () => void
  onSent?: (replyId: string) => void
  draft?: Draft
  onDraftChange?: (draft: Draft) => void
  canSend?: boolean
  stopReplyId?: string
  ref?: Ref<HTMLTextAreaElement>
}

/** What was typed after `sent` while main took it: the Input keeps that. */
function unsent(text: string, sent: string) {
  return text.startsWith(sent) ? text.slice(sent.length) : text
}

function withoutAttachments(
  attachments: readonly Attachment[],
  ids: readonly string[]
) {
  return attachments.filter(({id}) => !ids.includes(id))
}

function carriesFiles(event: DragEvent) {
  return event.dataTransfer.types.includes('Files')
}

function PickNotes({pick}: {pick: ReturnType<typeof useModelPick>}) {
  if (!pick.notice && !pick.heldBecause) return null

  return (
    <p className="flex w-full flex-wrap justify-end gap-x-2 text-xs font-normal text-muted-foreground">
      {pick.notice && <span>{pick.notice}</span>}
      {pick.heldBecause && <span>{pick.heldBecause}</span>}
    </p>
  )
}

function refusalOf(state: ReturnType<typeof usePromptSend>['state']) {
  return state.status === 'refused' ? state.error : null
}

function DraftAttachments(props: ComponentProps<typeof AttachmentList>) {
  const {attachments, pending = []} = props

  if (attachments.length === 0 && pending.length === 0) return null

  return (
    <InputGroupAddon align="block-start">
      <AttachmentList {...props} />
    </InputGroupAddon>
  )
}

function OfflineNote({online}: {online: boolean}) {
  if (online) return null

  return (
    <p role="note" className="mb-1 px-1 text-xs text-muted-foreground">
      Offline · sending waits for the connection
    </p>
  )
}

function SendOrStop({
  treeId,
  stopReplyId,
  canSend,
  onStopped,
}: {
  treeId: string
  stopReplyId: string | undefined
  canSend: boolean
  onStopped: () => void
}) {
  if (stopReplyId !== undefined) {
    return (
      <StopButton
        treeId={treeId}
        replyId={stopReplyId}
        variant="default"
        onGoneWithFocus={onStopped}
      />
    )
  }

  return (
    <InputGroupButton
      type="submit"
      variant="default"
      size="sm"
      disabled={!canSend}
    >
      Send
    </InputGroupButton>
  )
}

function useOwnMode(treeId: string) {
  return useTree(treeId)?.permissionMode ?? null
}

function TreePermissionModeLabel({treeId}: {treeId: string}) {
  return <PermissionModeLabel treeId={treeId} ownMode={useOwnMode(treeId)} />
}

export function PromptInput({
  treeId,
  parentReplyId,
  onFocus,
  onSent,
  draft: kept,
  onDraftChange,
  canSend = true,
  stopReplyId,
  ref,
}: PromptInputProps) {
  const promptSend = usePromptSend(treeId, parentReplyId)
  const {sendKey} = useSettings()
  const tellSent = useTreeMode(treeId, useOwnMode(treeId)).sent
  const form = useRef<HTMLFormElement>(null)
  const [ownDraft, setOwnDraft] = useState(EMPTY_DRAFT)
  const [fieldSize, setFieldSize] = useState<FieldSize | null>(null)
  const current = kept ?? ownDraft
  const {text: draft, attachments, model: picked} = current
  const latest = useRef(current)
  const attachedTo = useAttachedReply(parentReplyId)
  const pick = useModelPick(picked, attachedTo)
  const {selected} = pick

  const reReadNote = useReReadNote(attachedTo, selected)
  const folderChip = useFolderChip(treeId, parentReplyId)

  const adds = useAttachmentAdds(attachment =>
    updateDraft({attachments: [...latest.current.attachments, attachment]})
  )

  const online = useOnline()
  const sending = promptSend.state.status === 'sending'
  const adding = adds.pending.some(({status}) => status === 'adding')
  const filesHeldBecause = attachmentsHeldBecause(attachments)

  const held =
    !canSend ||
    !online ||
    sending ||
    adding ||
    filesHeldBecause !== null ||
    pick.heldBecause !== null

  const empty = draft.trim() === '' && attachments.length === 0

  useEffect(() => {
    latest.current = current
  }, [current])

  function updateDraft(changes: Partial<Draft>) {
    const next = {...latest.current, ...changes}

    latest.current = next
    setOwnDraft(next)
    onDraftChange?.(next)
  }

  function send() {
    if (held || !selected || empty) return

    const {provider, model} = selected
    const attachmentIds = attachments.map(({id}) => id)

    promptSend.submit({
      text: draft,
      attachmentIds,
      model: {provider, model},
      onSent: replyId => {
        const now = latest.current

        updateDraft({
          text: unsent(now.text, draft),
          attachments: withoutAttachments(now.attachments, attachmentIds),
        })
        setFieldSize(null)
        tellSent(provider)
        onSent?.(replyId)
      },
    })
  }

  function onKeyDown(event: KeyboardEvent) {
    if (sendsOn(sendKey, event)) {
      event.preventDefault()
      send()
    }
  }

  return (
    <form
      ref={form}
      className="nowheel nopan w-full"
      data-takes-files
      onSubmit={event => {
        event.preventDefault()
        send()
      }}
      onDragOver={event => {
        if (carriesFiles(event)) event.preventDefault()
      }}
      onDrop={event => {
        if (!carriesFiles(event)) return

        event.preventDefault()
        adds.attach([...event.dataTransfer.files])
      }}
    >
      {reReadNote && (
        <p role="note" className="mb-1 px-1 text-xs text-muted-foreground">
          {reReadNote}
        </p>
      )}
      <OfflineNote online={online} />
      <LimitCard
        treeId={treeId}
        stopReplyId={stopReplyId}
        picked={selected}
        pick={pick}
        onPick={model => updateDraft({model})}
      >
        <InputGroup className="bg-background">
          <DraftAttachments
            attachments={attachments}
            provider={selected?.provider}
            pending={adds.pending}
            onRemove={id =>
              updateDraft({
                attachments: withoutAttachments(latest.current.attachments, [
                  id,
                ]),
              })
            }
            onDismiss={adds.dismiss}
            onWorkInFolder={folderChip.onWorkInFolder}
          />
          <PromptField
            ref={ref}
            aria-label="Prompt"
            placeholder={parentReplyId === null ? 'Ask anything' : 'Reply…'}
            size={fieldSize}
            onResize={setFieldSize}
            value={draft}
            onFocus={onFocus}
            onChange={event => updateDraft({text: event.target.value})}
            onKeyDown={onKeyDown}
            onPaste={event => {
              const files = [...event.clipboardData.files]

              if (files.length === 0) return

              event.preventDefault()
              adds.attach(files)
            }}
          />
          <InputGroupAddon
            align="block-end"
            className="flex-wrap justify-between"
          >
            <FieldError className="text-xs">
              {filesHeldBecause ?? refusalOf(promptSend.state)}
            </FieldError>
            <div className="ml-auto flex items-center gap-1">
              <AttachButton onPicked={adds.attach} />
              <TreePermissionModeLabel treeId={treeId} />
              <InputUsage picked={selected} />
              <ModelPicker pick={pick} onPick={model => updateDraft({model})} />
              <SendOrStop
                treeId={treeId}
                stopReplyId={stopReplyId}
                canSend={!held && selected !== null && !empty}
                onStopped={() =>
                  form.current?.querySelector('textarea')?.focus()
                }
              />
            </div>
            <PickNotes pick={pick} />
          </InputGroupAddon>
        </InputGroup>
      </LimitCard>
      <WorkInFolderDialog {...folderChip.dialog} />
    </form>
  )
}
