import type {QueryClient} from '@tanstack/react-query'
import type {CommandResult, TurnIds} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'
import type {Prompt, Reply, ReplyProgress} from '@uz/contract/turns'

export type Turns = CommandResult<'tree.turns'>

export function turnsKey(treeId: string) {
  return ['turns', treeId] as const
}

export function withProgress(
  reply: Reply,
  {
    status,
    content,
    contextSize,
    contextWindow,
    failure,
    compacted,
    rebuilt,
    subagents,
  }: ReplyProgress
): Reply {
  return {
    ...reply,
    status,
    content,
    contextSize,
    contextWindow,
    failure,
    compacted,
    rebuilt,
    subagents,
  }
}

export function updateSavedReply(
  queryClient: QueryClient,
  {treeId, replyId}: {treeId: string; replyId: string},
  update: (saved: Reply) => Reply
) {
  queryClient.setQueryData<Turns>(turnsKey(treeId), turns =>
    turns
      ? {
          ...turns,
          replies: turns.replies.map(saved =>
            saved.id === replyId ? update(saved) : saved
          ),
        }
      : turns
  )
}

function updateSavedPrompt(
  queryClient: QueryClient,
  {treeId, promptId}: {treeId: string; promptId: string},
  update: (saved: Prompt) => Prompt
) {
  queryClient.setQueryData<Turns>(turnsKey(treeId), turns =>
    turns
      ? {
          ...turns,
          prompts: turns.prompts.map(saved =>
            saved.id === promptId ? update(saved) : saved
          ),
        }
      : turns
  )
}

/**
 * Main reports a saved Turn's files once it has recorded them, or failed to: a
 * Reply's after it finishes, a Prompt's User edit after it is sent.
 */
export function addReportedFiles(
  queryClient: QueryClient,
  event: AppEvent
): event is Extract<
  AppEvent,
  {type: 'FILES_CHANGED' | 'FILES_NOT_SAVED' | 'USER_EDITED'}
> {
  if (event.type === 'FILES_CHANGED') {
    updateSavedReply(queryClient, event, saved => ({
      ...saved,
      files: event.files,
    }))

    return true
  }

  if (event.type === 'FILES_NOT_SAVED') {
    updateSavedReply(queryClient, event, saved => ({
      ...saved,
      filesNotSaved: true,
    }))

    return true
  }

  if (event.type === 'USER_EDITED') {
    updateSavedPrompt(queryClient, event, saved => ({
      ...saved,
      userEdit: event.files,
    }))
    // The list fetched just after the send can predate it and land later.
    void queryClient.invalidateQueries({queryKey: turnsKey(event.treeId)})

    return true
  }

  return false
}

function without(turns: Turns, {promptIds, replyIds}: TurnIds): Turns {
  const prompts = new Set(promptIds)
  const replies = new Set(replyIds)

  return {
    prompts: turns.prompts.filter(prompt => !prompts.has(prompt.id)),
    replies: turns.replies.filter(reply => !replies.has(reply.id)),
  }
}

export function removeDeleted(
  queryClient: QueryClient,
  treeId: string,
  deleted: TurnIds
) {
  queryClient.setQueryData<Turns>(turnsKey(treeId), turns =>
    turns ? without(turns, deleted) : turns
  )
}

export function addSent(
  queryClient: QueryClient,
  treeId: string,
  {prompt, reply, removed}: CommandResult<'prompt.send'>
) {
  queryClient.setQueryData<Turns>(turnsKey(treeId), turns => {
    const kept = turns ? without(turns, removed) : {prompts: [], replies: []}

    return {
      prompts: [...kept.prompts, prompt],
      replies: [...kept.replies, reply],
    }
  })
}
