import type {ClientRequest} from './protocol/ClientRequest'
import type {RequestId} from './protocol/RequestId'
import type {ServerNotification} from './protocol/ServerNotification'
import type {Account} from './protocol/v2/Account'
import type {AccountLoginCompletedNotification} from './protocol/v2/AccountLoginCompletedNotification'
import type {AgentMessageDeltaNotification} from './protocol/v2/AgentMessageDeltaNotification'
import type {CodexErrorInfo} from './protocol/v2/CodexErrorInfo'
import type {ErrorNotification} from './protocol/v2/ErrorNotification'
import type {ItemGuardianApprovalReviewCompletedNotification} from './protocol/v2/ItemGuardianApprovalReviewCompletedNotification'
import type {LoginAccountResponse} from './protocol/v2/LoginAccountResponse'
import type {McpServerOauthLoginCompletedNotification} from './protocol/v2/McpServerOauthLoginCompletedNotification'
import type {McpServerOauthLoginResponse} from './protocol/v2/McpServerOauthLoginResponse'
import type {McpServerStatus} from './protocol/v2/McpServerStatus'
import type {McpServerStatusUpdatedNotification} from './protocol/v2/McpServerStatusUpdatedNotification'
import type {McpToolCallStatus} from './protocol/v2/McpToolCallStatus'
import type {Model as CodexModel} from './protocol/v2/Model'
import type {ModelListResponse} from './protocol/v2/ModelListResponse'
import type {PatchChangeKind} from './protocol/v2/PatchChangeKind'
import type {RateLimitWindow} from './protocol/v2/RateLimitWindow'
import type {ServerRequestResolvedNotification} from './protocol/v2/ServerRequestResolvedNotification'
import type {Thread} from './protocol/v2/Thread'
import type {ThreadItem} from './protocol/v2/ThreadItem'
import type {ThreadTokenUsage} from './protocol/v2/ThreadTokenUsage'
import type {ThreadTurnsListResponse} from './protocol/v2/ThreadTurnsListResponse'
import type {TokenUsageBreakdown} from './protocol/v2/TokenUsageBreakdown'
import type {Turn} from './protocol/v2/Turn'
import type {TurnError} from './protocol/v2/TurnError'

import {RefusalSchema} from '#modules/failures/main'
import {z} from 'zod'

import {SKILL_RESPONSES} from './skill-wire'

const ThreadSchema = z.looseObject({
  id: z.string(),
  path: z.string().nullable(),
  forkedFromId: z.string().nullable(),
}) satisfies z.ZodType<Pick<Thread, 'id' | 'path' | 'forkedFromId'>>

const TurnErrorSchema = z.looseObject({
  message: z.string(),
  codexErrorInfo: z
    .union([z.string(), z.looseObject({})])
    .nullable()
    .optional(),
}) satisfies z.ZodType<
  Pick<TurnError, 'message'> & Partial<Pick<TurnError, 'codexErrorInfo'>>
>

type HttpStatusVariant = Pick<
  Extract<
    CodexErrorInfo,
    {responseStreamDisconnected: unknown}
  >['responseStreamDisconnected'],
  'httpStatusCode'
>

const HttpStatusSchema = z
  .record(
    z.string(),
    z.looseObject({
      httpStatusCode: z.number().nullable(),
    }) satisfies z.ZodType<HttpStatusVariant>
  )
  .transform(variant => Object.values(variant).at(0)?.httpStatusCode ?? null)

const RetryErrorSchema = TurnErrorSchema.transform(error => ({
  ...error,
  httpStatusCode: HttpStatusSchema.safeParse(error.codexErrorInfo).data ?? null,
}))

const TurnSchema = z.looseObject({
  id: z.string(),
  status: z.enum(['completed', 'interrupted', 'failed', 'inProgress']),
  error: TurnErrorSchema.nullable(),
}) satisfies z.ZodType<
  Pick<Turn, 'id' | 'status'> & {error: Pick<TurnError, 'message'> | null}
>

/** `planType` may be a plan this Codex doesn't know yet, so it stays a string. */
const AccountSchema = z.looseObject({
  type: z.string(),
  email: z.string().nullable().optional(),
  planType: z.string().optional(),
}) satisfies z.ZodType<
  Partial<Pick<Extract<Account, {type: 'chatgpt'}>, 'email'>>
>

const OpenedThreadSchema = z.looseObject({
  thread: ThreadSchema,
  model: z.string(),
})

export const RESPONSES = {
  initialize: z.looseObject({}),
  'account/login/start': z.looseObject({
    type: z.literal('chatgpt'),
    loginId: z.string(),
    authUrl: z.url(),
  }) satisfies z.ZodType<Extract<LoginAccountResponse, {type: 'chatgpt'}>>,
  'account/login/cancel': z.looseObject({}),
  'account/read': z.looseObject({
    account: AccountSchema.nullable(),
  }),
  'account/logout': z.looseObject({}),
  'thread/start': OpenedThreadSchema,
  'thread/resume': OpenedThreadSchema,
  'thread/fork': OpenedThreadSchema,
  'thread/read': z.looseObject({thread: ThreadSchema}),
  'thread/unsubscribe': z.looseObject({}),
  'thread/delete': z.looseObject({}),
  'thread/revert': z.looseObject({thread: ThreadSchema}),
  'thread/inject_items': z.looseObject({}),
  'thread/turns/list': z.looseObject({
    data: z.array(z.looseObject({id: z.string()})),
    nextCursor: z.string().nullable(),
  }) satisfies z.ZodType<
    Pick<ThreadTurnsListResponse, 'nextCursor'> & {
      data: Pick<Turn, 'id'>[]
    }
  >,
  'model/list': z.looseObject({
    data: z.array(
      z.looseObject({
        model: z.string(),
        displayName: z.string(),
        isDefault: z.boolean(),
      })
    ),
    nextCursor: z.string().nullable(),
  }) satisfies z.ZodType<
    Pick<ModelListResponse, 'nextCursor'> & {
      data: Pick<CodexModel, 'model' | 'displayName' | 'isDefault'>[]
    }
  >,
  'turn/start': z.looseObject({turn: z.looseObject({id: z.string()})}),
  'turn/interrupt': z.looseObject({}),
  'mcpServerStatus/list': z.looseObject({
    data: z.array(
      z.looseObject({
        name: z.string(),
        runtimeStatus: z.string().nullable(),
      }) satisfies z.ZodType<Pick<McpServerStatus, 'name'>>
    ),
  }),
  ...SKILL_RESPONSES,
  'mcpServer/oauth/login': z.looseObject({
    authorizationUrl: z.url(),
    loginId: z.string().optional(),
  }) satisfies z.ZodType<McpServerOauthLoginResponse>,
} satisfies Partial<Record<ClientRequest['method'], z.ZodType>>

export type Method = keyof typeof RESPONSES

export type ParamsOf<M extends Method> = Extract<
  ClientRequest,
  {method: M}
>['params']

export type ResponseOf<M extends Method> = z.infer<(typeof RESPONSES)[M]>

export const inTurn = {threadId: z.string(), turnId: z.string()}

const DeltaSchema = z.looseObject({...inTurn, delta: z.string()})

const LastUsageSchema = z.looseObject({
  inputTokens: z.number(),
  outputTokens: z.number(),
  totalTokens: z.number(),
}) satisfies z.ZodType<
  Pick<TokenUsageBreakdown, 'inputTokens' | 'outputTokens' | 'totalTokens'>
>

const ThreadTokenUsageSchema = z.looseObject({
  last: LastUsageSchema,
  modelContextWindow: z.number().nullable().catch(null),
}) satisfies z.ZodType<Pick<ThreadTokenUsage, 'modelContextWindow'>>

export const AgentMessageItemSchema = z.looseObject({
  type: z.literal('agentMessage'),
  id: z.string(),
  text: z.string(),
})

type ItemOf<T extends ThreadItem['type']> = Extract<ThreadItem, {type: T}>

const ToolStatusSchema = z.enum([
  'inProgress',
  'completed',
  'failed',
  'declined',
]) satisfies z.ZodType<ItemOf<'commandExecution'>['status']>

const CommandExecutionItemSchema = z.looseObject({
  type: z.literal('commandExecution'),
  id: z.string(),
  command: z.string(),
  cwd: z.string(),
  status: ToolStatusSchema,
  aggregatedOutput: z.string().nullable(),
  exitCode: z.number().nullable(),
}) satisfies z.ZodType<
  Pick<
    ItemOf<'commandExecution'>,
    | 'type'
    | 'id'
    | 'command'
    | 'cwd'
    | 'status'
    | 'aggregatedOutput'
    | 'exitCode'
  >
>

const FileChangeItemSchema = z.looseObject({
  type: z.literal('fileChange'),
  id: z.string(),
  changes: z.array(
    z.looseObject({
      path: z.string(),
      kind: z.looseObject({
        type: z.enum(['add', 'delete', 'update']),
        move_path: z.string().nullish().catch(undefined),
      }),
      diff: z.string(),
    })
  ),
  status: ToolStatusSchema,
}) satisfies z.ZodType<
  Pick<ItemOf<'fileChange'>, 'type' | 'id' | 'status'> & {
    changes: (Pick<ItemOf<'fileChange'>['changes'][number], 'path' | 'diff'> & {
      kind: Pick<PatchChangeKind, 'type'>
    })[]
  }
>

export const McpToolCallItemSchema = z.looseObject({
  type: z.literal('mcpToolCall'),
  id: z.string(),
  server: z.string(),
  tool: z.string(),
  status: z.enum([
    'inProgress',
    'completed',
    'failed',
  ]) satisfies z.ZodType<McpToolCallStatus>,
  arguments: z.unknown(),
  result: z
    .looseObject({content: z.array(z.unknown())})
    .nullish()
    .catch(null),
  error: z.looseObject({message: z.string()}).nullish().catch(null),
}) satisfies z.ZodType<
  Pick<ItemOf<'mcpToolCall'>, 'type' | 'id' | 'server' | 'tool' | 'status'>
>

export const ToolItemSchema = z.union([
  CommandExecutionItemSchema,
  FileChangeItemSchema,
  McpToolCallItemSchema,
])

const ItemSchema = z.union([
  AgentMessageItemSchema,
  ToolItemSchema,
  z.looseObject({type: z.string()}),
])

export type Item = z.infer<typeof ItemSchema>

export type ToolItem = z.infer<typeof ToolItemSchema>

type FileChanges = Extract<ToolItem, {type: 'fileChange'}>['changes']

export function pathsReached(changes: FileChanges) {
  return changes.flatMap(({path, kind}) =>
    kind.move_path ? [path, kind.move_path] : [path]
  )
}

// No `item/completed` comes for a compaction that fails or a hook stops, and
// the `{id}`-only item can't tell one that installed nothing apart.
export const CONTEXT_COMPACTION =
  'contextCompaction' satisfies ThreadItem['type']

const RateLimitWindowSchema = z.looseObject({
  usedPercent: z.number(),
  resetsAt: z.number().nullable(),
}) satisfies z.ZodType<Pick<RateLimitWindow, 'usedPercent' | 'resetsAt'>>

const RateLimitsSchema = z.looseObject({
  primary: RateLimitWindowSchema.nullable().catch(null),
  secondary: RateLimitWindowSchema.nullable().catch(null),
  rateLimitReachedType: z.string().nullable().optional().catch(null),
})

export type RateLimits = z.infer<typeof RateLimitsSchema>

function notification<
  M extends ServerNotification['method'],
  P extends z.ZodType,
>(method: M, params: P) {
  return z.looseObject({method: z.literal(method), params})
}

export const RequestIdSchema = z.union([
  z.string(),
  z.number(),
]) satisfies z.ZodType<RequestId>

// The Reviewer's payload is UNSTABLE in the protocol, so an action or status
// this Codex doesn't name still parses (`codex-auto-review`).
const ReviewActionSchema = z.looseObject({type: z.string()})

const ReviewSchema = z.looseObject({
  ...inTurn,
  reviewId: z.string(),
  targetItemId: z.string().nullable(),
  review: z.looseObject({
    status: z.string(),
    rationale: z.string().nullable(),
  }),
  action: ReviewActionSchema,
}) satisfies z.ZodType<
  Pick<
    ItemGuardianApprovalReviewCompletedNotification,
    'threadId' | 'turnId' | 'reviewId' | 'targetItemId'
  >
>

export type ReviewAction = z.infer<typeof ReviewActionSchema>

export const NotificationSchema = z.discriminatedUnion('method', [
  notification(
    'mcpServer/startupStatus/updated',
    z.looseObject({
      threadId: z.string().nullable(),
      name: z.string(),
      status: z.string(),
      error: z.string().nullable(),
      failureReason: z.string().nullable().catch(null),
    }) satisfies z.ZodType<
      Pick<McpServerStatusUpdatedNotification, 'threadId' | 'name' | 'error'>
    >
  ),
  notification(
    'mcpServer/oauthLogin/completed',
    z.looseObject({
      name: z.string(),
      threadId: z.string().nullable(),
      loginId: z.string().nullish(),
      success: z.boolean(),
    }) satisfies z.ZodType<
      Pick<
        McpServerOauthLoginCompletedNotification,
        'name' | 'threadId' | 'loginId' | 'success'
      >
    >
  ),
  notification('item/autoApprovalReview/started', ReviewSchema),
  notification('item/autoApprovalReview/completed', ReviewSchema),
  notification(
    'account/login/completed',
    z.looseObject({
      loginId: z.string().nullable(),
      success: z.boolean(),
      error: z.string().nullable(),
    }) satisfies z.ZodType<
      Pick<AccountLoginCompletedNotification, 'loginId' | 'success' | 'error'>
    >
  ),
  notification(
    'item/agentMessage/delta',
    z.looseObject({
      ...inTurn,
      itemId: z.string(),
      delta: z.string(),
    }) satisfies z.ZodType<AgentMessageDeltaNotification>
  ),
  notification(
    'account/rateLimits/updated',
    z.looseObject({rateLimits: RateLimitsSchema})
  ),
  notification('item/reasoning/summaryTextDelta', DeltaSchema),
  notification('item/reasoning/textDelta', DeltaSchema),
  notification('item/started', z.looseObject({...inTurn, item: ItemSchema})),
  notification('item/completed', z.looseObject({...inTurn, item: ItemSchema})),
  notification(
    'thread/tokenUsage/updated',
    z.looseObject({...inTurn, tokenUsage: ThreadTokenUsageSchema})
  ),
  // One per retry of a failed request. When Codex gives up, the failure comes
  // with `turn/completed`.
  notification(
    'error',
    z.looseObject({
      ...inTurn,
      willRetry: z.boolean(),
      error: RetryErrorSchema,
    }) satisfies z.ZodType<
      Pick<ErrorNotification, 'threadId' | 'turnId' | 'willRetry'> & {
        error: Pick<TurnError, 'message'>
      }
    >
  ),
  notification(
    'turn/started',
    z.looseObject({
      threadId: z.string(),
      turn: z.looseObject({id: z.string(), rootTurnId: z.string().nullish()}),
    })
  ),
  notification(
    'turn/completed',
    z.looseObject({threadId: z.string(), turn: TurnSchema})
  ),
  notification(
    'serverRequest/resolved',
    z.looseObject({
      threadId: z.string(),
      requestId: RequestIdSchema,
    }) satisfies z.ZodType<ServerRequestResolvedNotification>
  ),
])

export type Notification = z.infer<typeof NotificationSchema>

export const ServerRequestSchema = z.looseObject({
  id: RequestIdSchema,
  method: z.string(),
})

export const AnswerSchema = z.looseObject({
  id: z.number(),
  result: z.unknown().optional(),
  error: z
    .looseObject({
      message: z.string(),
      data: RefusalSchema.optional().catch(undefined),
    })
    .optional(),
})
