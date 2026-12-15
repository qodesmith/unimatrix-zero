import type {Database} from '#modules/database/main'
import type {Claim, ClaimedWorkingCopy} from '#modules/tree-files/main'
import type {FinishedReply} from './in-flight'
import type {Writer} from './rows'
import type {AttachmentDirs, ListedModels} from './thread'
import type {Command} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'
import type {HostCommand, ReplyRequest, SignInRequest} from '@uz/contract/host'
import type {PermissionMode} from '@uz/contract/permissions'
import type {ProviderId} from '@uz/contract/providers'
import type {CompactionSettings} from '@uz/contract/settings'

export interface ReplyHosts {
  ready(provider: ProviderId): boolean
  signedOut(provider: ProviderId): boolean
  /** Its vendor program won't start, or is being downloaded again. */
  wontStart(provider: ProviderId): boolean
  send(provider: ProviderId, command: HostCommand): void
}

export type ToolLibraries = Pick<
  ReplyRequest,
  'skills' | 'skillRoots' | 'mcpServers'
>

/** Read once the Working copy is filled, as its own Skills are in it. */
export type ToolLibrariesFor = (
  treeId: string,
  workingCopy: string
) => ToolLibraries

export interface TurnsDeps {
  db: Database
  publish: (event: AppEvent) => void
  hosts: ReplyHosts
  vendorProgramFor: (provider: ProviderId) => SignInRequest
  /**
   * Waits for `ready`, so it never writes into a Snapshot being taken or a
   * folder still being filled.
   */
  workingCopyFor: (
    claim: Claim,
    /** The transaction that saves the Reply, so a folder not made saves nothing. */
    tx?: Writer
  ) => ClaimedWorkingCopy
  onRepliesDeleted: (treeId: string) => void
  compactionSettingsFor: (provider: ProviderId) => CompactionSettings
  permissionMode: () => PermissionMode
  platform: NodeJS.Platform
  sandboxFolders: Pick<
    ReplyRequest,
    'hiddenFolders' | 'treesFolder' | 'workingCopiesFolder'
  >
  listedModels: ListedModels
  attachmentDirs: AttachmentDirs
  now: () => Date
  onTurnsChanged: (treeId: string) => void
  onReplyFinished: (finished: FinishedReply) => void
  /**
   * The Tree's Skills and MCP servers as the libraries and its filled Working
   * copy hold them now.
   */
  toolLibrariesFor: ToolLibrariesFor
}

export type NewPrompt = Omit<Extract<Command, {type: 'prompt.send'}>, 'type'>

export type CardAnswer = Omit<
  Extract<Command, {type: 'reply.answer-approval'}>,
  'type'
>
