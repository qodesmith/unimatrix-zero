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

// Without a denied read, Codex reruns blocked commands unsandboxed, unasked.
function sandboxProfile(request: Configured, user: UserHome) {
  const {workingCopy, hiddenFolders, attachmentFolders} = request

  const denied = [
    ...credentialFolders(user),
    ...hiddenFolders,
    ...workingCopySplits(request).flatMap(split => otherTreeFolders(split)),
    ...otherTreeFolders(attachmentFolders),
  ]

  const writable = [workingCopy, ...packageCaches(user)]

  // MXC runs no command while a denied folder's parent is missing.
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
    // Models marked `multi_agent_version: v2` ignore `features.multi_agent`.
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
