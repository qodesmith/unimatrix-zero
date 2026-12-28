import {z} from 'zod'

export const UPDATE_COMMANDS = [
  z.strictObject({type: z.literal('updates.check')}),
  z.strictObject({type: z.literal('updates.download')}),
  z.strictObject({type: z.literal('updates.dismiss-failure')}),
  z.strictObject({type: z.literal('updates.restart')}),
  z.strictObject({type: z.literal('updates.close-whats-new')}),
] as const

const Done = z.strictObject({})

export const UPDATE_RESULTS = {
  'updates.check': z.strictObject({
    outcome: z.enum(['found', 'latest', 'needs-reinstall', 'failed-here']),
  }),
  'updates.download': Done,
  'updates.dismiss-failure': Done,
  'updates.restart': Done,
  'updates.close-whats-new': Done,
} as const
