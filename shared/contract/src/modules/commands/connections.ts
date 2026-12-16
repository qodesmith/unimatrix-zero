import {ProviderIdSchema} from '#modules/providers/main'
import {z} from 'zod'

const ProviderConnectCommand = z.strictObject({
  type: z.literal('provider.connect'),
  provider: ProviderIdSchema,
})

const SignInOpenPageCommand = z.strictObject({
  type: z.literal('sign-in.open-page'),
  provider: ProviderIdSchema,
})

const SignInCodeCommand = z.strictObject({
  type: z.literal('sign-in.code'),
  provider: ProviderIdSchema,
  code: z.string().trim().min(1),
})

const SignInCancelCommand = z.strictObject({
  type: z.literal('sign-in.cancel'),
  provider: ProviderIdSchema,
})

/** How many of the Provider's Replies are being written, across every Tree. */
const ProviderRunningRepliesCommand = z.strictObject({
  type: z.literal('provider.running-replies'),
  provider: ProviderIdSchema,
})

const ProviderSignOutCommand = z.strictObject({
  type: z.literal('provider.sign-out'),
  provider: ProviderIdSchema,
})

const ProviderRemoveCommand = z.strictObject({
  type: z.literal('provider.remove'),
  provider: ProviderIdSchema,
})

const ProviderDownloadAgainCommand = z.strictObject({
  type: z.literal('provider.download-again'),
  provider: ProviderIdSchema,
})

/** Reads every usage window again; fails when the read does. */
const UsageRefreshCommand = z.strictObject({
  type: z.literal('usage.refresh'),
  provider: ProviderIdSchema,
})

export const CONNECTION_COMMANDS = [
  ProviderConnectCommand,
  SignInOpenPageCommand,
  SignInCodeCommand,
  SignInCancelCommand,
  ProviderRunningRepliesCommand,
  ProviderSignOutCommand,
  ProviderRemoveCommand,
  ProviderDownloadAgainCommand,
  UsageRefreshCommand,
] as const

const Done = z.strictObject({})

export const CONNECTION_RESULTS = {
  'provider.connect': Done,
  'sign-in.open-page': Done,
  'sign-in.code': Done,
  'sign-in.cancel': Done,
  'provider.running-replies': z.strictObject({count: z.int().min(0)}),
  'provider.sign-out': Done,
  'provider.remove': Done,
  'provider.download-again': Done,
  'usage.refresh': Done,
} as const
