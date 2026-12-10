import type {UserHome} from '#modules/sandbox/main'
import type {SkillRules} from './skills'
import type {ReplyRequest} from '@uz/contract/host'
import type {SandboxAvailability} from '@uz/contract/providers'

import {credentialFolders, packageCaches} from '#modules/sandbox/main'
import {otherTreeFolders, workingCopySplits} from '#modules/tree-folder/main'
import fs from 'node:fs'
import path from 'node:path'

import {mcpConfigOf} from './mcp-servers'

export interface LoadedThread {
  id: string
  model: string
  config: ThreadConfig | null
  turns: string[]
  path: string | null
}

type Configured = Pick<
  ReplyRequest,
  | 'compactionSettings'
  | 'tools'
  | 'permissionMode'
  | 'treeId'
  | 'workingCopy'
  | 'treesFolder'
  | 'workingCopiesFolder'
  | 'linkedFolder'
  | 'hiddenFolders'
  | 'attachmentFolders'
  | 'mcpServers'
>

export function isSandboxed(
  {permissionMode}: Pick<ReplyRequest, 'permissionMode'>,
  sandbox: SandboxAvailability
) {
  return permissionMode !== 'full-access' && sandbox.available
}

const PROFILE = 'uz'

// A denied read is what stops Codex rerunning a blocked command outside the
// Sandbox unasked (ADR 0018). `:workspace` writes in `cwd` and temp, offline.
function sandboxProfile(request: Configured, user: UserHome) {
  const {workingCopy, hiddenFolders, attachmentFolders} = request

  const denied = [
    ...credentialFolders(user),
    ...hiddenFolders,
    // A command the user lets out of the Sandbox keeps only the denied
    // folders, so denying the folder of every Tree would hide this one too.
    ...workingCopySplits(request).flatMap(split => otherTreeFolders(split)),
    ...otherTreeFolders(attachmentFolders),
  ]

  const writable = [workingCopy, ...packageCaches(user)]

  // MXC starts no command at all while a denied folder's parent folder is missing.
  const deniable =
    user.platform === 'win32'
      ? denied.filter(
          folder =>
            fs
              .statSync(path.dirname(folder), {throwIfNoEntry: false})
              ?.isDirectory() === true
        )
      : denied

  return {
    default_permissions: PROFILE,
    permissions: {
      [PROFILE]: {
        extends: ':workspace',
        filesystem: Object.fromEntries([
          ...deniable.map(folder => [folder, 'deny']),
          ...writable.map(folder => [folder, 'write']),
        ]),
      },
    },
  }
}

/**
 * Omits keys that default to Codex's own: a resume without one goes back to
 * that default.
 */
export function configOf(
  request: Configured,
  sandbox: SandboxAvailability,
  user: UserHome,
  skillRules: SkillRules = {}
) {
  const {threshold} = request.compactionSettings
  const {tools} = request

  return {
    ...(threshold === null ? {} : {model_auto_compact_token_limit: threshold}),
    ...(tools.webSearch ? {} : {web_search: 'disabled'}),
    // Not `features.multi_agent`, which Models marked `multi_agent_version: v2`
    // ignore. A thread started with this never gets Subagents back.
    ...(tools.subagents ? {} : {'agents.enabled': false}),
    'skills.bundled.enabled': tools.chatgptBuiltInSkills,
    'features.plugins': tools.chatgptRemotePlugins,
    'features.apps': tools.chatgptRemotePlugins,
    ...mcpConfigOf(request.mcpServers),
    ...skillRules,
    ...(isSandboxed(request, sandbox) ? sandboxProfile(request, user) : {}),
  }
}

export type ThreadConfig = ReturnType<typeof configOf>

export function loadThread(
  threads: Map<string, LoadedThread>,
  opened: {thread: {id: string; path: string | null}; model: string},
  turns: string[],
  config: ThreadConfig | null
): LoadedThread {
  const thread = {
    id: opened.thread.id,
    model: opened.model,
    config,
    turns,
    path: opened.thread.path,
  }

  threads.set(thread.id, thread)

  return thread
}
