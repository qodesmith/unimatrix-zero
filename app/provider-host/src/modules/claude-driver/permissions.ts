import type {ReplyApprovals} from '#modules/approvals/main'
import type {SessionMcpTools} from './mcp-tools'
import type {
  CanUseTool,
  HookCallbackMatcher,
  Options,
  PreToolUseHookSpecificOutput,
} from '@anthropic-ai/claude-agent-sdk'
import type {ReplyRequest} from '@uz/contract/host'
import type {ApprovalAction} from '@uz/contract/permissions'

import {
  holdsEveryTree,
  holdsHiddenFolder,
  isHidden,
  isInAnotherBranch,
  isInAnotherTree,
  isInWorkingCopy,
  isOffLimits,
  namesBelow,
  realPath,
  workingCopySplits,
} from '#modules/tree-folder/main'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {z} from 'zod'

import {mcpToolsHook} from './mcp-tools'
import {SANDBOXED_MODES} from './modes'
import {projectKeyOf} from './transcripts'

export interface SessionApprovals {
  current: ReplyApprovals | null
}

/** Reads never ask, in any mode: `default` asks for one outside `cwd`. */
const READS = 'Read|Glob|Grep'

const EDITS = 'Write|Edit|NotebookEdit'

const DENIED = 'The user denied this.'

const NO_HOST = 'This connection names no host, so it can’t be allowed.'

const CANT_BE_READ = 'This path is in a folder that can’t be read from here.'

const CHANGED_ELSEWHERE =
  'This path is in a folder that can’t be changed from here.'

function anotherBranchRefusal(workingCopy: string) {
  return `This path is in another branch’s working folder, which you may read but never change. Write only in your own, ${workingCopy}.`
}

const ABOVE_THE_TREES =
  'This search covers folders that can’t be read from here. Search a narrower folder.'

export const ToolInputSchema = z.object({
  file_path: z.string().min(1).optional().catch(undefined),
  path: z.string().min(1).optional().catch(undefined),
  pattern: z.string().min(1).optional().catch(undefined),
  notebook_path: z.string().min(1).optional().catch(undefined),
  command: z.string().optional().catch(undefined),
  url: z.string().optional().catch(undefined),
  dangerouslyDisableSandbox: z.boolean().optional().catch(undefined),
  host: z.string().min(1).optional().catch(undefined),
})

type ToolInput = z.infer<typeof ToolInputSchema>

const MCP_TOOL = /^mcp__(.+?)__(.+)$/

const SANDBOX_NETWORK = 'SandboxNetworkAccess'

/** `claude` trims a path and expands `~` before resolving it. */
function asClaudeReads(given: string) {
  const trimmed = given.trim()

  if (trimmed === '~') return os.homedir()

  return trimmed.startsWith('~/')
    ? path.join(os.homedir(), trimmed.slice(2))
    : trimmed
}

function withPathsRead(input: ToolInput): ToolInput {
  const {file_path: filePath, path: folder, notebook_path: notebookPath} = input

  return {
    ...input,
    file_path: filePath && asClaudeReads(filePath),
    path: folder && asClaudeReads(folder),
    notebook_path: notebookPath && asClaudeReads(notebookPath),
  }
}

function editOf(filePath: string, workingCopy: string): ApprovalAction {
  const absolute = path.resolve(workingCopy, filePath)

  return {
    kind: 'edit',
    paths: [absolute],
    inTreeFiles: isInWorkingCopy(workingCopy, absolute),
  }
}

function hostOf(url: string | undefined) {
  return url !== undefined && URL.canParse(url) ? new URL(url).hostname : null
}

function hostIn(toolName: string, input: ToolInput) {
  if (toolName === SANDBOX_NETWORK) return input.host ?? null

  return toolName === 'WebFetch' ? hostOf(input.url) : null
}

export function actionOf(
  toolName: string,
  given: ToolInput,
  workingCopy: string
): ApprovalAction {
  const input = withPathsRead(given)
  const {file_path: filePath, notebook_path: notebookPath, command} = input
  const host = hostIn(toolName, input)
  const [, server, tool] = MCP_TOOL.exec(toolName) ?? []

  if ((toolName === 'Write' || toolName === 'Edit') && filePath) {
    return editOf(filePath, workingCopy)
  }

  if (toolName === 'NotebookEdit' && notebookPath) {
    return editOf(notebookPath, workingCopy)
  }

  if (
    (toolName === 'Bash' || toolName === 'PowerShell') &&
    command !== undefined
  ) {
    return input.dangerouslyDisableSandbox
      ? {kind: 'command', command, outsideSandbox: true}
      : {kind: 'command', command}
  }

  if (host) {
    return toolName === SANDBOX_NETWORK
      ? {kind: 'host', host, fromCommand: true}
      : {kind: 'host', host}
  }

  if (server && tool) return {kind: 'mcp-tool', server, tool}

  return {kind: 'tool', name: toolName}
}

/**
 * A Subagent's call is never shown, and the id of the Sandbox's network prompt
 * names no tool call, so neither card sits at one.
 */
function placeOf(toolName: string, toolUseID: string, agentID?: string) {
  if (agentID) return {subagentId: agentID}

  return toolName === SANDBOX_NETWORK ? {} : {toolCallId: toolUseID}
}

/**
 * `claude`'s own suggestions are never passed back: one for a Write turns the
 * whole session to accepting edits.
 */
export function askOn(
  asking: SessionApprovals,
  workingCopy: string
): CanUseTool {
  return async (toolName, input, {signal, toolUseID, agentID}) => {
    const approvals = asking.current
    const parsed = ToolInputSchema.parse(input)

    // A card with no host would read as one for a tool, and so would its grant.
    if (toolName === SANDBOX_NETWORK && !parsed.host) {
      return {behavior: 'deny', message: NO_HOST}
    }

    const allowed =
      approvals !== null &&
      (await approvals.ask({
        action: actionOf(toolName, parsed, workingCopy),
        ...placeOf(toolName, toolUseID, agentID),
        signal,
      }))

    return allowed
      ? {behavior: 'allow', updatedInput: input}
      : {behavior: 'deny', message: DENIED}
  }
}

const HookInputSchema = z.object({
  tool_name: z.string(),
  tool_input: ToolInputSchema,
})

function readTargets(toolName: string, input: ToolInput, workingCopy: string) {
  const {file_path: filePath, path: folder, pattern} = input

  const globbed =
    toolName === 'Glob' && pattern
      ? [path.resolve(workingCopy, folder ?? '.', pattern)]
      : []

  return [filePath, folder, ...globbed].filter(target => target !== undefined)
}

const GLOB_CHARACTER = /[*?[{]/u

function globRoot(searched: string, pattern: string) {
  const wildcardAt = pattern.search(GLOB_CHARACTER)

  return wildcardAt === -1
    ? path.resolve(searched, pattern)
    : path.dirname(path.resolve(searched, `${pattern.slice(0, wildcardAt)}_`))
}

function searchRoots(toolName: string, input: ToolInput, workingCopy: string) {
  const {path: folder, pattern} = input
  const searched = path.resolve(workingCopy, folder ?? '.')

  if (toolName === 'Grep') return [searched]

  return toolName === 'Glob' && pattern ? [globRoot(searched, pattern)] : []
}

export type SandboxFolders = Pick<
  ReplyRequest,
  | 'treeId'
  | 'workingCopy'
  | 'treesFolder'
  | 'workingCopiesFolder'
  | 'linkedFolder'
  | 'hiddenFolders'
  | 'attachmentFolders'
>

/**
 * Each Tree's Working copies and attachments are split the way the Trees'
 * folders are, so the rules for another Tree's files hold for all of them.
 */
function perTree(folders: SandboxFolders) {
  return [...workingCopySplits(folders), folders.attachmentFolders]
}

function holdsEveryTreeOf(folders: SandboxFolders, root: string) {
  return perTree(folders).some(split => holdsEveryTree(split, root))
}

function isInAnotherTreeOf(folders: SandboxFolders, target: string) {
  const absolute = path.resolve(folders.workingCopy, target)

  return perTree(folders).some(split => isInAnotherTree(split, absolute))
}

type ReadFolders = SandboxFolders & {configDir: string}

function keysOf(folder: string) {
  return fs.existsSync(folder)
    ? [projectKeyOf(folder), projectKeyOf(realPath(folder))]
    : []
}

/**
 * A session forked from another Branch names that Branch's saved outputs, so
 * the key of every Working copy of this Tree counts.
 */
function isThisTreesKey(folders: SandboxFolders, key: string) {
  const [first, others] = workingCopySplits(folders)

  const linked =
    folders.linkedFolder === undefined ? [] : keysOf(folders.linkedFolder)

  return (
    [...keysOf(folders.workingCopy), ...keysOf(first.own), ...linked].includes(
      key
    ) || keysOf(others.own).some(prefix => key.startsWith(`${prefix}-`))
  )
}

/**
 * Oversized tool output lives under
 * `<configDir>/projects/<key>/<session>/tool-results/`; on Windows the key may
 * hold a short name like `RUNNER~1`.
 */
function isSavedOutput({configDir, ...folders}: ReadFolders, file: string) {
  const [key, , folder] =
    namesBelow(
      path.join(configDir, 'projects'),
      path.resolve(folders.workingCopy, file)
    ) ?? []

  return (
    folder === 'tool-results' &&
    key !== undefined &&
    isThisTreesKey(folders, key)
  )
}

function hiddenRefusal(
  roots: string[],
  file: string | undefined,
  folders: ReadFolders
) {
  const looked = file === undefined ? roots : [file]

  if (
    looked.some(
      target => isHidden(folders, target) && !isSavedOutput(folders, target)
    )
  ) {
    return CANT_BE_READ
  }

  return roots.some(root => holdsHiddenFolder(folders, root))
    ? ABOVE_THE_TREES
    : null
}

function refusal(toolName: string, input: ToolInput, folders: ReadFolders) {
  const {workingCopy} = folders
  const roots = searchRoots(toolName, input, workingCopy)

  if (roots.some(root => holdsEveryTreeOf(folders, root))) {
    return ABOVE_THE_TREES
  }

  if (
    readTargets(toolName, input, workingCopy).some(target =>
      isInAnotherTreeOf(folders, target)
    )
  ) {
    return CANT_BE_READ
  }

  return hiddenRefusal(roots, input.file_path, folders)
}

/**
 * A Read deny rule can't hide the Trees' folder, the folder of each Tree's
 * attachments or `claude`'s config folder, since a deny beats every allow and
 * would hide this Tree's own files, attachments and saved outputs; the hook
 * refuses those reads instead (ADR 0018).
 */
export function readDecision(
  toolName: string,
  input: ToolInput,
  folders: ReadFolders
): Decision {
  const reason = refusal(toolName, withPathsRead(input), folders)

  return reason === null
    ? {permissionDecision: 'allow'}
    : {permissionDecision: 'deny', permissionDecisionReason: reason}
}

type Decision = Pick<
  PreToolUseHookSpecificOutput,
  'permissionDecision' | 'permissionDecisionReason'
>

function editTarget(toolName: string, input: ToolInput) {
  const {file_path: filePath, notebook_path: notebookPath} =
    withPathsRead(input)

  return toolName === 'NotebookEdit' ? notebookPath : filePath
}

/**
 * An edit into another Tree's files, another Branch's, an attachment or the
 * app's folders is refused, not carded (ADR 0018).
 */
export function editDecision(
  toolName: string,
  input: ToolInput,
  folders: SandboxFolders
): Decision {
  const target = editTarget(toolName, input)

  if (target === undefined || !isOffLimits(folders, target)) return {}

  return {
    permissionDecision: 'deny',
    permissionDecisionReason: isInAnotherBranch(folders, target)
      ? anotherBranchRefusal(folders.workingCopy)
      : CHANGED_ELSEWHERE,
  }
}

/**
 * Full access protects nothing of the user's, but the app keeps its own
 * Branches apart: an edit into another Branch's files is refused there too.
 * A command can still reach them.
 */
function fullAccessEditDecision(
  toolName: string,
  input: ToolInput,
  folders: SandboxFolders
): Decision {
  const target = editTarget(toolName, input)

  if (target === undefined || !isInAnotherBranch(folders, target)) return {}

  return {
    permissionDecision: 'deny',
    permissionDecisionReason: anotherBranchRefusal(folders.workingCopy),
  }
}

function preToolUse(
  matcher: string,
  decide: (toolName: string, input: ToolInput) => Decision
): HookCallbackMatcher {
  return {
    matcher,
    hooks: [
      async input => {
        const {tool_name: toolName, tool_input: toolInput} =
          HookInputSchema.parse(input)

        return {
          hookSpecificOutput: {
            hookEventName: 'PreToolUse',
            ...decide(toolName, toolInput),
          },
        }
      },
    ],
  }
}

export function permissionOptions(
  request: Pick<ReplyRequest, 'permissionMode' | 'vendorProgram'> &
    SandboxFolders,
  asking: SessionApprovals,
  mcpTools: SessionMcpTools | null
): Options {
  const {permissionMode, workingCopy, vendorProgram} = request
  const folders = {...request, configDir: vendorProgram.configDir}

  if (permissionMode === 'full-access') {
    return {
      permissionMode: 'bypassPermissions',
      allowDangerouslySkipPermissions: true,
      hooks: {
        PreToolUse: [
          preToolUse(EDITS, (toolName, input) =>
            fullAccessEditDecision(toolName, input, request)
          ),
        ],
      },
    }
  }

  return {
    // Under Auto, a call the Reviewer can't decide comes to `canUseTool` too.
    permissionMode: SANDBOXED_MODES[permissionMode].permissionMode,
    canUseTool: askOn(asking, workingCopy),
    // An allow here skips `canUseTool`.
    hooks: {
      PreToolUse: [
        preToolUse(READS, (toolName, input) =>
          readDecision(toolName, input, folders)
        ),
        preToolUse(EDITS, (toolName, input) =>
          editDecision(toolName, input, request)
        ),
        ...(mcpTools ? [mcpToolsHook(mcpTools)] : []),
      ],
    },
  }
}
