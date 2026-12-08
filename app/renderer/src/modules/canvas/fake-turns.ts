import type {TreeIndex} from './tree'
import type {Attachment} from '@uz/contract/attachments'
import type {Prompt, Reply} from '@uz/contract/turns'

import {indexTurns} from './tree'

const treeId = '01a16096-00ad-7d3b-8205-6b76ddc26ce0'

let clock = 0

function nextCreatedAt() {
  clock += 1

  return new Date(Date.UTC(2026, 9, 19, 12, 0, clock)).toISOString()
}

export function fakePrompt(
  id: string,
  parentReplyId: string | null,
  fields: Partial<Prompt> = {}
): Prompt {
  return {
    id,
    treeId,
    parentReplyId,
    text: id,
    attachments: [],
    userEdit: [],
    createdAt: nextCreatedAt(),
    ...fields,
  }
}

export function fakeReply(
  id: string,
  promptId: string,
  fields: Partial<Reply> = {}
): Reply {
  return {
    id,
    treeId,
    promptId,
    provider: 'claude',
    model: 'fake',
    status: 'complete',
    content: [{type: 'text', text: id}],
    contextSize: null,
    contextWindow: null,
    failure: null,
    compacted: false,
    rebuilt: false,
    systemPromptId: '019ab3c0-5e1f-7000-8000-000000000001',
    files: [],
    createdAt: nextCreatedAt(),
    ...fields,
  }
}

export function fakeAttachment(
  name: string,
  fields: Partial<Attachment> = {}
): Attachment {
  return {
    id: `attachment-${name}`,
    name,
    mediaType: 'text/plain',
    size: 3,
    shrunkSize: null,
    folderPath: null,
    missing: false,
    extraction: null,
    ...fields,
  }
}

export function indexOf(prompts: Prompt[], replies: Reply[]): TreeIndex {
  return indexTurns({prompts, replies})
}
