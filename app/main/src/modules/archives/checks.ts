import type {ArchiveManifest, ArchivedSessionLine, ArchivedTree} from './format'
import type {ProviderId} from '@uz/contract/providers'

import {AttachmentMediaTypeSchema} from '@uz/contract/attachments'
import {OwnSkillSwitchSchema} from '@uz/contract/skills'
import path from 'node:path'

import {UnreadableArchive} from './reader'

const SHA256 = /^[\da-f]{64}$/u

const CLAUDE_PROJECT_KEY = /^[\dA-Za-z-]+$/u

const CODEX_PROJECT_KEY = 'codex'

const ATTACHMENT_FILE =
  /^attachments\/(?:shrunk\/(?<shrunk>[^/.]+)\.[^/]+|(?<original>[^/]+))$/u

function refuseUnless(condition: boolean) {
  if (!condition) throw new UnreadableArchive()
}

/** One name inside its own folder, as the app saves attachments. */
function isPlainName(name: string) {
  return (
    name !== '' &&
    name !== '.' &&
    name !== '..' &&
    !/[\\/]/u.test(name) &&
    !/\p{Cc}/u.test(name)
  )
}

/** Relative, inside the folder it is joined to, in either separator. */
function isInside(relative: string) {
  if (relative === '') return true

  const parts = relative.split(/[\\/]/u)

  return (
    !path.isAbsolute(relative) &&
    !path.win32.isAbsolute(relative) &&
    parts.every(part => part !== '..' && part !== '' && !/\p{Cc}/u.test(part))
  )
}

/** The folders the app makes for a Tree's Working copies, and no others. */
function isOwnFolder(treeId: string, folder: string) {
  return (
    folder === `trees/${treeId}` ||
    new RegExp(`^working-copies/${treeId}/[\\da-f]{8}$`, 'u').test(folder)
  )
}

function checkAttachments(tree: ArchivedTree) {
  for (const attachment of tree.attachments) {
    const mediaType = AttachmentMediaTypeSchema.safeParse(attachment.mediaType)

    refuseUnless(mediaType.success && isPlainName(attachment.name))

    const isFolder = attachment.mediaType === 'inode/directory'
    refuseUnless(isFolder === (attachment.sha256 === null))
  }
}

function checkTurns(tree: ArchivedTree) {
  const promptIds = new Set(tree.prompts.map(({id}) => id))
  const replyIds = new Set(tree.replies.map(({id}) => id))
  const attachmentIds = new Set(tree.attachments.map(({id}) => id))
  const systemPromptIds = new Set(tree.systemPrompts.map(({id}) => id))
  const answered = tree.replies.map(({promptId}) => promptId)

  refuseUnless(
    promptIds.size === tree.prompts.length &&
      replyIds.size === tree.replies.length &&
      new Set(answered).size === answered.length &&
      answered.every(id => promptIds.has(id)) &&
      systemPromptIds.has(tree.systemPromptId) &&
      tree.replies.every(({systemPromptId}) =>
        systemPromptIds.has(systemPromptId)
      )
  )

  for (const prompt of tree.prompts) {
    refuseUnless(
      (prompt.parentReplyId === null || replyIds.has(prompt.parentReplyId)) &&
        prompt.attachmentIds.every(id => attachmentIds.has(id))
    )
  }

  for (const compaction of tree.compactions) {
    refuseUnless(
      compaction.replyId === null || replyIds.has(compaction.replyId)
    )
  }
}

/**
 * The cross-references a strict schema can't check, and every name the
 * Restore joins to a folder: a hostile Archive could name `../` anywhere.
 */
export function checkTree(tree: ArchivedTree, treeId: string) {
  refuseUnless(tree.id === treeId)
  checkAttachments(tree)
  checkTurns(tree)

  for (const row of tree.workingCopies) {
    refuseUnless(row.linked || isOwnFolder(tree.id, row.folder))
  }

  for (const skill of tree.ownSkills) {
    refuseUnless(OwnSkillSwitchSchema.safeParse(skill).success)
  }
}

export function checkSessionLine(
  line: ArchivedSessionLine,
  provider: ProviderId
) {
  refuseUnless(
    provider === 'chatgpt'
      ? line.projectKey === CODEX_PROJECT_KEY
      : CLAUDE_PROJECT_KEY.test(line.projectKey)
  )
  refuseUnless(
    line.kind === 'entry'
      ? isInside(line.subpath)
      : line.path !== '' && isInside(line.path)
  )
}

export function checkLargeFile(name: string, sha256: string) {
  refuseUnless(SHA256.test(name) && name === sha256)
}

/**
 * A Restore writes an attachment under the hash in its name, where the user's
 * next copy of that file would find it.
 */
export function checkAttachmentFiles(files: ArchiveManifest['files']) {
  for (const {path: listed, sha256} of files) {
    const groups = ATTACHMENT_FILE.exec(listed)?.groups
    const name = groups?.shrunk ?? groups?.original

    if (name !== undefined) refuseUnless(name === sha256)
  }
}
