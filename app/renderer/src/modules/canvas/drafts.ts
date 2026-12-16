import type {WantedModel} from '#modules/models/main'
import type {TreeIndex} from './tree'
import type {Attachment} from '@uz/contract/attachments'
import type {Prompt, Reply} from '@uz/contract/turns'

export interface Draft {
  text: string
  attachments: readonly Attachment[]
  model: WantedModel | null
}

export type DraftKey = string | null

export const EMPTY_DRAFT: Draft = {text: '', attachments: [], model: null}

interface Restored {
  at: DraftKey
  before: Draft | undefined
  after: Draft
}

export interface Drafts {
  byInput: ReadonlyMap<DraftKey, Draft>
  restored: ReadonlyMap<string, Restored>
}

export const NO_DRAFTS: Drafts = {byInput: new Map(), restored: new Map()}

function isEmptyDraft({text, attachments, model}: Draft) {
  return text === '' && attachments.length === 0 && model === null
}

export function holdsPrompt(draft: Draft | undefined) {
  if (!draft) return false

  return draft.text.trim() !== '' || draft.attachments.length > 0
}

function sameModel(a: WantedModel | null, b: WantedModel | null) {
  if (a === null || b === null) return a === b

  return a.provider === b.provider && a.model === b.model && a.entry === b.entry
}

function sameDraft(a: Draft | undefined, b: Draft | undefined) {
  if (a === undefined || b === undefined) return a === b

  return (
    a.text === b.text &&
    a.attachments.length === b.attachments.length &&
    a.attachments.every(({id}, at) => b.attachments[at]?.id === id) &&
    sameModel(a.model, b.model)
  )
}

function put(
  byInput: Map<DraftKey, Draft>,
  at: DraftKey,
  draft: Draft | undefined
) {
  if (draft === undefined || isEmptyDraft(draft)) byInput.delete(at)
  else byInput.set(at, draft)
}

export function withDraft(drafts: Drafts, at: DraftKey, draft: Draft): Drafts {
  if (sameDraft(drafts.byInput.get(at), draft)) return drafts

  const byInput = new Map(drafts.byInput)
  put(byInput, at, draft)

  return {...drafts, byInput}
}

function withPromptBelow(
  draft: Draft | undefined,
  {text, attachments}: Prompt
) {
  return {
    text: draft?.text.trim() ? `${draft.text}\n\n${text}` : text,
    attachments: [...(draft?.attachments ?? []), ...attachments],
  }
}

function stackedOn(
  restored: ReadonlyMap<string, Restored>,
  byInput: ReadonlyMap<DraftKey, Draft>,
  under: Restored
) {
  for (const [replyId, over] of restored) {
    if (
      over.at === under.at &&
      sameDraft(over.before, under.after) &&
      sameDraft(byInput.get(over.at), over.after)
    ) {
      return {replyId, over}
    }
  }

  return null
}

function takeOut(
  byInput: Map<DraftKey, Draft>,
  restored: Map<string, Restored>,
  taken: Restored,
  index: TreeIndex
) {
  const {at, before, after} = taken

  if (sameDraft(byInput.get(at), after)) {
    put(byInput, at, before)

    return
  }

  const stacked = stackedOn(restored, byInput, taken)
  const reply = stacked && index.replyById.get(stacked.replyId)
  const prompt = reply && index.promptById.get(reply.promptId)

  if (!stacked || !prompt) return

  const rebased: Draft = {
    ...withPromptBelow(before, prompt),
    model: stacked.over.after.model,
  }

  byInput.set(at, rebased)
  restored.set(stacked.replyId, {at, before, after: rebased})
}

function modelOf({provider, model}: Reply): WantedModel {
  return {provider, model, entry: null}
}

/**
 * A Retry with runs the Reply again on another Model, which the restored Prompt
 * follows unless the user picked one for it.
 */
function followRetry(
  byInput: Map<DraftKey, Draft>,
  restored: Map<string, Restored>,
  reply: Reply
) {
  const taken = restored.get(reply.id)

  if (!taken) return false

  const {at, after} = taken
  const model = modelOf(reply)
  const draft = byInput.get(at)

  if (sameModel(after.model, model) || !draft) return false

  restored.set(reply.id, {...taken, after: {...after, model}})

  if (sameModel(draft.model, after.model)) byInput.set(at, {...draft, model})

  return true
}

/**
 * A failed Reply's Prompt returns to its Input below any draft; a successful
 * Retry, or a send from another window, takes it back out unless edited.
 */
export function reconcileDrafts(drafts: Drafts, index: TreeIndex): Drafts {
  const byInput = new Map(drafts.byInput)
  const restored = new Map(drafts.restored)
  let changed = false

  for (const replyId of drafts.restored.keys()) {
    const taken = restored.get(replyId)
    const reply = index.replyById.get(replyId)

    if (reply?.status === 'failed' || reply?.status === 'streaming') {
      changed = followRetry(byInput, restored, reply) || changed

      continue
    }

    if (!taken) continue

    restored.delete(replyId)
    takeOut(byInput, restored, taken, index)
    changed = true
  }

  for (const reply of index.replies) {
    const prompt = index.promptById.get(reply.promptId)

    if (reply.status !== 'failed' || restored.has(reply.id) || !prompt) {
      continue
    }

    const at = prompt.parentReplyId
    const before = byInput.get(at)

    const after: Draft = {
      ...withPromptBelow(before, prompt),
      model: modelOf(reply),
    }

    byInput.set(at, after)
    restored.set(reply.id, {at, before, after})
    changed = true
  }

  return changed ? {byInput, restored} : drafts
}
