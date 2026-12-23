import {z} from 'zod'

import {SignInRequestSchema} from './sign-in-request'

export const OneShotRequestSchema = z.strictObject({
  model: z.string().min(1),
  prompt: z.string().min(1),
  vendorProgram: SignInRequestSchema,
  /**
   * Asked inside a throwaway copy of this session, made at `messageId`. With
   * none, a fresh session with no tools.
   */
  fork: z
    .strictObject({
      sessionId: z.string(),
      messageId: z.string(),
      /** As on a Reply's fork. */
      servedThrough: z.string().min(1).optional(),
      /** As on `ReplyRequest`: Codex writes their rollouts back too. */
      subagentIds: z.array(z.string().min(1)),
    })
    .optional(),
  stream: z.boolean().optional(),
})

export type OneShotRequest = z.infer<typeof OneShotRequestSchema>

export type OneShotFork = NonNullable<OneShotRequest['fork']>

export const OneShotFinishedMessage = z.strictObject({
  type: z.literal('ONE_SHOT_FINISHED'),
  requestId: z.string().min(1),
  outcome: z.discriminatedUnion('ok', [
    z.strictObject({ok: z.literal(true), text: z.string()}),
    z.strictObject({ok: z.literal(false), message: z.string()}),
  ]),
})

export type OneShotFinished = z.infer<typeof OneShotFinishedMessage>

/** Only for a request with `stream` set. */
export const OneShotTextMessage = z.strictObject({
  type: z.literal('ONE_SHOT_TEXT'),
  requestId: z.string().min(1),
  delta: z.string().min(1),
})
