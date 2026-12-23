import {z} from 'zod'

export const OpenTreeSchema = z.strictObject({
  treeId: z.uuid().nullable(),
  chatOpen: z.boolean(),
})

export type OpenTree = z.infer<typeof OpenTreeSchema>
