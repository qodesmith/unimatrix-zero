import {z} from 'zod'

/** What only the window knows about the open Tree. */
export const OpenTreeSchema = z.strictObject({
  /** Null with no Tree open. */
  treeId: z.uuid().nullable(),
  chatOpen: z.boolean(),
})

export type OpenTree = z.infer<typeof OpenTreeSchema>
